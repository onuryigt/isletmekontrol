using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;

// The window's turn with a slow printer, without the window: the real HubShell, LocalPrints and
// Bridge against an in-memory page storage and a printer that answers only when told to.
static class LocalPrintsTests
{
    private static int count;

    static void Check(bool condition, string what)
    {
        if (!condition) throw new Exception("Local print check failed: " + what);
        count++;
    }

    static void Until(Func<bool> done, string what)
    {
        for (var i = 0; i < 1500 && !done(); i++) Thread.Sleep(10);
        Check(done(), what);
    }

    /// <summary>A delivery ends when the check releases it.</summary>
    sealed class SlowPorts : IPrinterPorts
    {
        public readonly List<string> Begun = new List<string>();
        public readonly SemaphoreSlim Release = new SemaphoreSlim(0);
        public volatile Func<Exception> Fail;
        public Action Checking;
        public int Count { get { lock (Begun) return Begun.Count; } }
        private async Task Send(string title)
        {
            lock (Begun) Begun.Add(title);
            var fail = Fail;
            if (fail != null) throw fail();
            await Release.WaitAsync();
        }
        public Task Network(string host, int port, byte[] bytes, CancellationToken stop) { return Send("ag"); }
        public Task Queue(string printer, byte[] bytes, string title, CancellationToken stop) { return Send(title); }
        public IList<string> Installed() { return new List<string> { "POS-80" }; }
        /// <summary>The search for the printer ends only when it is cancelled.</summary>
        public volatile bool Endless;
        public volatile int Searches;
        public async Task<bool> Reachable(string host, int port, CancellationToken stop)
        {
            Searches++;
            if (Checking != null) Checking();
            if (Endless) await Task.Delay(Timeout.Infinite, stop);
            return true;
        }
        public string Mac(string host) { return null; }
        public IList<string> Networks() { return new List<string> { "10.0.0" }; }
        public Task<List<string>> Discover(CancellationToken stop) { return Task.FromResult(new List<string>()); }
    }

    sealed class NoLink : IBridgeLink
    {
        public Task<BridgeReply> Send(string method, string path, object body, int timeoutMs, CancellationToken stop) { throw new IOException("panel yok"); }
        public Task Stream(Action open, Action<string, string> message, CancellationToken stop) { throw new IOException("panel yok"); }
    }

    /// <summary>Kasa.WindowPage's stand-in: both parts of the turn script on one storage.</summary>
    sealed class TillPage : IShellPage
    {
        private readonly ShellTests.MemoryPage page;
        private readonly string args;
        private readonly Func<long> clock;
        private readonly bool answerLost;
        public object Receipts;
        public TillPage(ShellTests.MemoryPage page, string args, Func<long> clock, bool answerLost) { this.page = page; this.args = args; this.clock = clock; this.answerLost = answerLost; }

        public async Task<string> Turn(string ops, bool hub, bool client)
        {
            var read = await page.Turn(ops, hub, client);
            if (read == null) return null;
            var a = Json.Array(Json.Parse("[" + args + "]"));
            var answer = new Dictionary<string, object>();
            lock (page.Store) {
                if ((bool)a[1]) page.Set("ik.pos.till", "{\"at\":" + clock() + "}");
                var write = Json.Object(a[0]);
                if (write.Count > 0) {
                    var map = Json.Object(Json.Parse(page.Get("ik.pos.lp.r") ?? "{}"));
                    foreach (var pair in write) { var r = Json.Object(pair.Value); r["at"] = (double)clock(); map[pair.Key] = r; }
                    page.Set("ik.pos.lp.r", Json.Write(map));
                    answer["saved"] = true;
                }
                if ((bool)a[2]) {
                    var jobs = Json.Array(Json.Parse(page.Get("ik.pos.lp.q") ?? "[]"));
                    if (jobs.Count > 0) { page.Set("ik.pos.lp.q", "[]"); answer["jobs"] = jobs; }
                }
            }
            if (answerLost) return null;
            Receipts = answer;
            return read;
        }
    }

    /// <summary>One till: what Kasa.Tick does, on a clock the check moves.</summary>
    sealed class Till
    {
        public readonly ShellTests.MemoryPage Page = new ShellTests.MemoryPage();
        public readonly SlowPorts Ports = new SlowPorts();
        public readonly List<string> Log = new List<string>();
        public readonly LocalPrints Prints;
        public readonly HubShell Hub;
        public readonly Bridge Bridge;
        public long Now = 1000000000000;
        public bool AnswerLost;

        public Till(string folder)
        {
            Prints = new LocalPrints(Line) { Clock = () => Interlocked.Read(ref Now) };
            Hub = ShellTests.Shell(Log);
            Bridge = new Bridge(new NoLink(), Ports, folder, Line, null);
        }

        private void Line(string line) { lock (Log) Log.Add(line); }

        public async Task Tick()
        {
            var page = new TillPage(Page, Prints.Args(true), () => Interlocked.Read(ref Now), AnswerLost);
            await Hub.Turn(page);
            Prints.Absorb(page.Receipts, Bridge.PrintLocal);
        }

        public void Turn(string what)
        {
            Check(Task.Run(() => Tick()).Wait(3000), "a turn ends without waiting for the printer: " + what);
        }

        public void Pass(int ms) { Interlocked.Add(ref Now, ms); }
        public double Mark { get { return Json.Number(Json.Parse(Page.Get("ik.pos.till") ?? "{}"), "at") ?? 0; } }

        public void Ask(params string[] ids)
        {
            var queue = Json.Array(Json.Parse(Page.Get("ik.pos.lp.q") ?? "[]"));
            foreach (var id in ids) queue.Add(Json.Parse(Job(id, Now, "USB")));
            Page.Set("ik.pos.lp.q", Json.Write(queue));
        }

        public string Result(string id)
        {
            var r = Json.Get(Json.Parse(Page.Get("ik.pos.lp.r") ?? "{}"), id);
            return r == null ? null : Json.True(r, "ok") ? "OK" : Json.Text(r, "code");
        }

        public string Queue { get { return Page.Get("ik.pos.lp.q"); } }
        public string Order { get { lock (Ports.Begun) return string.Join(",", Ports.Begun.Select(t => t.Replace("Fiş ", ""))); } }
    }

    static string Job(string id, long at, string connection)
    {
        return "{\"id\":\"" + id + "\",\"kind\":\"" + (id.EndsWith("DRAWER") ? "DRAWER" : "RECEIPT") + "\",\"at\":" + at + ",\"copies\":1,\"printer\":{\"id\":\"u1\",\"name\":\"Kasa\",\"connection\":\"" + connection +
            "\",\"usbName\":\"POS-80\",\"host\":\"10.0.0.9\",\"port\":9100,\"columns\":42},\"document\":{\"lines\":[{\"text\":\"x\"}]}}";
    }

    public static int Run()
    {
        count = 0;
        var root = Path.Combine(Path.GetTempPath(), "kasa-yerel-" + Guid.NewGuid().ToString("N"));
        var made = 0;
        Func<Till> open = () => new Till(Path.Combine(root, "k" + ++made));
        try {
            // --- a slow delivery does not stop the turns: mark, other tills, order, one at a time
            var till = open();
            var sim = new ShellTests.HubPageSim(till.Page);
            till.Hub.PageUp(true);
            till.Page.Set(HubShell.ConfigKey, ShellTests.HubConfig(7, ShellTests.Secret));
            till.Turn("settings");
            sim.WriteState();
            till.Turn("state");
            till.Ask("a", "b:DRAWER");
            till.Turn("the queue is taken");
            Until(() => till.Ports.Count == 1, "first delivery begins");
            for (var i = 1; i <= 14; i++) {
                till.Pass(1000);
                till.Turn("second " + i);
                Check(till.Mark == till.Now, "the till's mark is fresh while the printer is slow");
            }
            Check(till.Ports.Count == 1 && till.Result("a") == null, "one delivery at a time, no outcome before it is known");
            var other = new HubClient("127.0.0.1", till.Hub.ListeningPort, "kasa-2", 7, HubCrypto.DeviceKey(ShellTests.Secret, "kasa-2"), "t") { OpKey = ShellTests.OpKey("kasa-2") };
            var asked = other.Command("r1", ShellTests.SendEntry(ShellTests.Uuid(1), "kasa-2"), 10000, CancellationToken.None);
            Until(() => { till.Turn("another till's request"); sim.Page.Script(); return asked.IsCompleted; }, "another till is answered while the printer is slow");
            Check(asked.Result.Ok && Json.Text(asked.Result.Data, "result") == "accepted" && till.Ports.Count == 1, "the request was carried during the delivery");

            // --- a new job meanwhile stays with the page, which can still take it back for certain
            till.Ask("c");
            till.Turn("busy");
            Check(till.Queue.Contains("\"c\""), "a new job is left in the page's queue while a batch is delivered");
            till.Ports.Release.Release();
            Until(() => { till.Turn("first outcome"); return till.Result("a") == "OK"; }, "first outcome written");
            Until(() => till.Ports.Count == 2, "the drawer pulse follows the receipt");
            till.Ports.Release.Release();
            Until(() => { till.Turn("second outcome"); return till.Result("b:DRAWER") == "OK"; }, "second outcome written");
            Until(() => { till.Turn("next batch"); return till.Ports.Count == 3; }, "the queue is taken again once the till is free");
            till.Ports.Release.Release();
            Until(() => { till.Turn("third outcome"); return till.Result("c") == "OK"; }, "third outcome written");
            Check(till.Order == "a,b:DRAWER,c", "each job delivered once, in order: " + till.Order);
            till.Hub.Dispose();

            // --- the page waits 60 s for a taken job: what waited too long is refused before that, never printed after
            till = open();
            till.Ask("yavas", "bekleyen");
            till.Pass(5000);
            till.Turn("taken at 5 s");
            Until(() => till.Ports.Count == 1, "slow delivery begins");
            till.Pass(40000);
            till.Turn("45 s");
            Check(till.Result("bekleyen") == null, "still within its time");
            till.Pass(1000);
            till.Turn("46 s");
            Check(till.Result("bekleyen") == "TIMEOUT" && till.Result("yavas") == null, "the waiting job is refused while the page still waits; the one at the printer stays unknown");
            till.Ports.Release.Release(5);
            Until(() => { till.Turn("late outcome"); return till.Result("yavas") == "OK"; }, "the slow one's real outcome");
            Check(till.Order == "yavas", "a refused job is never printed");
            till.Ask("eski");
            till.Pass(61000);
            till.Turn("old job");
            Until(() => { till.Turn("old job"); return till.Result("eski") == "TIMEOUT"; }, "a job left by a page long gone is refused");
            Check(till.Order == "yavas", "the old job is not printed");

            // --- the turn comes exactly when the first delivery ends, with no turn in between
            till = open();
            till.Ask("yavas", "bekleyen");
            till.Turn("taken");
            Until(() => till.Ports.Count == 1, "delivery begins");
            till.Pass(50000);
            till.Ports.Release.Release(5);
            Until(() => { till.Turn("after"); return till.Result("bekleyen") != null; }, "outcome of the second");
            Check(till.Result("bekleyen") == "TIMEOUT" && till.Order == "yavas", "age is judged when the delivery would start, not when the batch was taken");

            // --- a printer looked for too long is not printed on afterwards
            till = open();
            till.Page.Set("ik.pos.lp.q", "[" + Job("ag", till.Now, "NETWORK") + "]");
            till.Ports.Fail = () => new PrintException("OFFLINE", "yanıt yok");
            till.Ports.Checking = () => { till.Pass(50000); till.Ports.Fail = null; };
            till.Turn("unreachable printer");
            Until(() => { till.Turn("unreachable printer"); return till.Result("ag") != null; }, "outcome");
            Check(till.Result("ag") == "OFFLINE" && till.Ports.Count == 1, "no second attempt after the page's time");

            // --- "not printed" is certain here, so it must be told while the page still waits (60 s)
            till = open();
            till.Page.Set("ik.pos.lp.q", "[" + Job("ag", till.Now, "NETWORK") + "]");
            till.Pass(44000);
            till.Ports.Fail = () => { till.Pass(3000); return new PrintException("OFFLINE", "yanıt yok"); };
            till.Turn("printer off, last moment");
            Until(() => { till.Turn("printer off, last moment"); return till.Result("ag") != null; }, "outcome at the last moment");
            Check(till.Result("ag") == "OFFLINE" && till.Ports.Searches == 0, "no search for the printer once the time is over");
            till = open();
            till.Page.Set("ik.pos.lp.q", "[" + Job("ag", till.Now, "NETWORK") + "]");
            till.Pass(40000);
            till.Ports.Fail = () => new PrintException("OFFLINE", "yanıt yok");
            till.Ports.Endless = true;
            till.Turn("printer looked for");
            Until(() => till.Ports.Searches == 1, "the search begins");
            till.Turn("searching");
            Check(till.Result("ag") == null, "still looked for within its time");
            till.Pass(6000);
            Until(() => { till.Turn("search cut"); return till.Result("ag") != null; }, "the search ends when the job's time is over");
            Check(till.Result("ag") == "OFFLINE" && till.Ports.Count == 1, "told as not printed at 46 s");

            // --- page away or reloaded: the outcome waits; a lost answer writes it again, same value
            till = open();
            till.Ask("a", "b");
            till.Turn("taken");
            Until(() => till.Ports.Count == 1, "delivery begins");
            till.Page.Gone = true;
            till.Ports.Release.Release();
            Until(() => till.Ports.Count == 2, "the next job goes on while the page loads");
            till.Turn("page away");
            Check(till.Result("a") == null, "nothing written, nothing claimed");
            till.Page.Gone = false;
            till.AnswerLost = true;
            till.Turn("the page went away before answering");
            till.Page.Remove("ik.pos.lp.r");
            till.AnswerLost = false;
            till.Turn("the new page");
            Check(till.Result("a") == "OK" && till.Result("b") == null, "the outcome survives the reload; the other stays unknown");
            till.Page.Remove("ik.pos.lp.r");
            till.Turn("once stored it is not written again");
            Check(till.Result("a") == null, "a stored outcome is written once");
            till.Ports.Release.Release();
            Until(() => { till.Turn("end"); return till.Result("b") == "OK"; }, "second outcome");

            // --- an unknown delivery is told as unknown and the same job is not sent again
            till = open();
            till.Ports.Fail = () => new IOException("yarım");
            till.Ask("yarim");
            Until(() => { till.Turn("unknown"); return till.Result("yarim") == "DELIVERY_UNKNOWN"; }, "unknown is told as unknown");
            till.Ports.Fail = null;
            till.Page.Remove("ik.pos.lp.r");
            till.Ask("yarim");
            Until(() => { till.Turn("asked again"); return till.Result("yarim") == "DELIVERY_UNKNOWN"; }, "asked again: still unknown");
            Check(till.Ports.Count == 1, "an unknown receipt is not sent twice");
            var broken = new LocalPrints(null) { Clock = () => 5 };
            broken.Args(true);
            broken.Absorb(Json.Parse("{\"jobs\":[{\"id\":\"x\",\"at\":5},{\"no\":1}]}"), (job, late) => { throw new Exception("beklenmeyen"); });
            Until(() => broken.Args(true).Contains("DELIVERY_UNKNOWN"), "an unexpected failure is unknown, never success");
            Check(broken.Args(false).EndsWith(",false,false"), "an unpaired till leaves no mark and takes nothing, but still writes outcomes");

            // --- each outcome asks for an early turn; storing an older outcome does not drop a newer one
            var first = new TaskCompletionSource<bool>();
            var second = new TaskCompletionSource<bool>();
            var wakes = 0;
            var calls = 0;
            var twice = new LocalPrints(null) { Clock = () => 5 };
            twice.Wanted += () => Interlocked.Increment(ref wakes);
            twice.Args(true);
            twice.Absorb(Json.Parse("{\"jobs\":[{\"id\":\"x\",\"at\":5},{\"id\":\"x\",\"at\":5}]}"), async (job, late) => {
                var nth = Interlocked.Increment(ref calls);
                await (nth == 1 ? first : second).Task;
                return new Dictionary<string, object> { { "ok", true }, { "nth", nth } };
            });
            first.SetResult(true);
            Until(() => Volatile.Read(ref wakes) == 1, "an outcome asks for a turn");
            Check(twice.Args(true).Contains("\"nth\":1"), "the older outcome is being written");
            second.SetResult(true);
            Until(() => Volatile.Read(ref wakes) == 2, "one request for a turn per outcome");
            twice.Absorb(Json.Parse("{\"saved\":true}"), null);
            Check(twice.Args(true).Contains("\"nth\":2"), "the newer outcome is still to be written");
            twice.Absorb(Json.Parse("{\"saved\":true}"), null);
            Check(twice.Args(true).StartsWith("{},"), "and is dropped only once stored");

            // --- closing: the delivery under way ends, nothing else starts
            till = open();
            till.Ask("a", "b");
            till.Turn("taken");
            Until(() => till.Ports.Count == 1, "delivery begins");
            till.Prints.Stop();
            till.Ask("c");
            till.Ports.Release.Release(5);
            Thread.Sleep(200);
            till.Turn("closed");
            Thread.Sleep(100);
            Check(till.Order == "a" && till.Queue.Contains("\"c\""), "no job starts after closing");
        } finally {
            try { Directory.Delete(root, true); } catch (Exception) { }
        }
        return count;
    }
}
