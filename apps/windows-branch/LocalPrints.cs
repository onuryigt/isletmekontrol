using System;
using System.Collections.Generic;
using System.Threading.Tasks;

// Receipts the sale screen built while the server was unreachable (docs/pos-cevrimdisi.md §22),
// kept apart from the window so it can be checked without one. The window runs one script per
// turn; this class decides what that script writes and takes, and delivers the taken jobs one
// after the other in the background. A turn therefore never waits for a printer: the till's mark
// and the hub channel (HubShell) keep going while a receipt prints.
//
// What the page does (apps/web/.../offline/tillPrint.ts) sets the rules here:
// - a job still in its queue after 8 s is taken back by the page and counts as not printed. New
//   jobs are therefore left there while a batch is being delivered;
// - a job taken from the queue is waited for 60 s, then its outcome is unknown to the page. A
//   taken job must have left for the printer, or be refused as TIMEOUT, well before that.
internal sealed class LocalPrints
{
    /// <summary>
    /// A job not sent to the printer this long after the page made it is refused. Shorter than the
    /// page's 60 s: the refusal (or an ordinary slow delivery) still reaches a page that waits.
    /// The search for a network printer that does not answer ends at the same moment (Bridge.Deliver).
    /// </summary>
    public const int StartWithinMs = 45000;

    /// <summary>
    /// Runs in the page: (results to add, till is paired, take the queue). Returns
    /// { saved: results are stored, jobs: what was taken }. A queue too large to carry stays; the page takes it back.
    /// Jobs in such a queue that no page waits for any more (60 s) are recorded as not printed and dropped, so it cannot block later receipts.
    /// </summary>
    public const string PageFunction =
        "function(w,b,t){var s=localStorage,J=JSON,r={};" +
        "if(b)try{s.setItem('ik.pos.till',J.stringify({at:Date.now()}));}catch(e){}" +
        "try{var n=0,m=null;try{m=J.parse(s.getItem('ik.pos.lp.r')||'{}');}catch(e){}" +
        "if(!m||typeof m!=='object'||Array.isArray(m))m={};" +
        "for(var k in w){w[k].at=Date.now();m[k]=w[k];n++;}" +
        "if(n){s.setItem('ik.pos.lp.r',J.stringify(m));r.saved=true;}}catch(e){}" +
        "if(t)try{var q=s.getItem('ik.pos.lp.q')||'[]';if(q.length<=4000000){var j=J.parse(q);" +
        "if(j.length){s.setItem('ik.pos.lp.q','[]');r.jobs=j;}}" +
        "else if(m){var a=J.parse(q),l=a.filter(function(x){return!(Math.abs(Date.now()-x.at)>60000);});" +
        "if(l.length<a.length){a.forEach(function(x){if(l.indexOf(x)<0)m[x.id]={ok:false,code:'TIMEOUT',error:'Fiş zamanında alınamadı.',at:Date.now()};});" +
        "s.setItem('ik.pos.lp.r',J.stringify(m));s.setItem('ik.pos.lp.q',J.stringify(l));}}}catch(e){}" +
        "return r;}";

    private readonly object gate = new object();
    private readonly Action<string> log;
    private readonly Queue<object> waiting = new Queue<object>();
    /// <summary>Outcomes the page's storage does not hold yet; kept over navigation and reload.</summary>
    private readonly Dictionary<string, Dictionary<string, object>> results = new Dictionary<string, Dictionary<string, object>>();
    private Dictionary<string, Dictionary<string, object>> sent = new Dictionary<string, Dictionary<string, object>>();
    private bool delivering;
    private bool stopped;

    /// <summary>The page compares its own Date.now() on this same PC.</summary>
    public Func<long> Clock = HubCrypto.UnixMs;
    /// <summary>An outcome waits to be written: the window may run a turn early.</summary>
    public event Action Wanted;

    public LocalPrints(Action<string> log) { this.log = log ?? (_ => { }); }

    /// <summary>Arguments of PageFunction for this turn (comma separated JSON).</summary>
    public string Args(bool paired)
    {
        lock (gate) {
            // Jobs behind a slow one are refused while the page still waits, not when their turn comes.
            for (var i = waiting.Count; i > 0; i--) {
                var job = waiting.Dequeue();
                if (Late(job)) Refuse(job); else waiting.Enqueue(job);
            }
            sent = new Dictionary<string, Dictionary<string, object>>(results);
            var write = new Dictionary<string, object>();
            foreach (var pair in sent) write[pair.Key] = pair.Value;
            var take = paired && !stopped && !delivering;
            return Json.Write(write) + (paired ? ",true" : ",false") + (take ? ",true" : ",false");
        }
    }

    /// <summary>The answer of the turn's script; null when it did not run (outcomes are then written again).</summary>
    public void Absorb(object answer, Func<object, Func<bool>, Task<Dictionary<string, object>>> print)
    {
        lock (gate) {
            if (Json.True(answer, "saved"))
                foreach (var pair in sent) {
                    Dictionary<string, object> now;
                    if (results.TryGetValue(pair.Key, out now) && now == pair.Value) results.Remove(pair.Key);
                }
            sent.Clear();
            foreach (var job in Json.Array(Json.Get(answer, "jobs")) ?? new List<object>())
                if (!string.IsNullOrEmpty(Json.Text(job, "id"))) waiting.Enqueue(job);
            if (delivering || stopped || waiting.Count == 0) return;
            delivering = true;
        }
        // Not on the caller's (window) thread, and not awaited by the turn.
        Task.Run(() => Deliver(print));
    }

    /// <summary>The window closed: the delivery under way ends by itself, no other one starts.</summary>
    public void Stop()
    {
        lock (gate) { stopped = true; waiting.Clear(); }
    }

    private async Task Deliver(Func<object, Func<bool>, Task<Dictionary<string, object>>> print)
    {
        for (;;) {
            object job;
            lock (gate) {
                if (stopped || waiting.Count == 0) { delivering = false; return; }
                job = waiting.Dequeue();
                if (Late(job)) { Refuse(job); continue; }
            }
            Dictionary<string, object> result;
            try {
                result = await print(job, () => Late(job)).ConfigureAwait(false);
            } catch (Exception e) {
                log("Yerel fiş sonucu alınamadı: " + e.Message);
                result = Failure("DELIVERY_UNKNOWN", "Fişin sonucu bilinmiyor; basılmış olabilir.");
            }
            lock (gate) results[Json.Text(job, "id")] = result;
            var wanted = Wanted;
            if (wanted != null) try { wanted(); } catch (Exception) { }
        }
    }

    private bool Late(object job)
    {
        return Math.Abs(Clock() - (Json.Number(job, "at") ?? 0)) > StartWithinMs;
    }

    /// <summary>Called under the gate for a job that never left for the printer.</summary>
    private void Refuse(object job)
    {
        var id = Json.Text(job, "id");
        log("Yerel fiş basılmadı, sırada çok bekledi (" + id + ").");
        results[id] = Failure("TIMEOUT", "Fiş zamanında alınamadı.");
    }

    private static Dictionary<string, object> Failure(string code, string error)
    {
        return new Dictionary<string, object> { { "ok", false }, { "code", code }, { "error", error } };
    }
}
