import { type DefaultError, MutationCache, type MutationOptions, type MutationState, type QueryClient, replaceEqualDeep } from '@tanstack/react-query';

type Send = NonNullable<MutationOptions<never, never, never>['mutationFn']>;
interface Sending { send: unknown; vars: unknown; answer: Promise<unknown> }

/**
 * Hızlı ikinci basış ikinci kaydı açmaz.
 *
 * `isPending` düğmeyi ancak ekran yenilenince kapatır; çift tıklamada ikinci basış o arada gelir.
 * Ekran yenilenmediyse iki basış da aynı `mutationFn` işlevini taşır. İçerik de aynıysa ikincisi
 * yeni istek göndermez, süren isteğin yanıtını bekler. Ekran yenilenince işlev değişir; ayrı
 * düğmenin ya da farklı içeriğin isteği hiç etkilenmez.
 */
export class SharedMutationCache extends MutationCache {
  private sending: Sending[] = [];

  build<TData, TError = DefaultError, TVariables = void, TOnMutateResult = unknown>(
    client: QueryClient,
    options: MutationOptions<TData, TError, TVariables, TOnMutateResult>,
    state?: MutationState<TData, TError, TVariables, TOnMutateResult>,
  ) {
    const send = options.mutationFn;
    if (!send) return super.build(client, options, state);
    return super.build(client, { ...options, mutationFn: (vars, context) => this.share(send as unknown as Send, vars, () => send(vars, context)) }, state);
  }

  private share<T>(send: Send, vars: unknown, start: () => Promise<T>): Promise<T> {
    // Dosya gibi düz olmayan değerler yalnız kendisiyle aynıdır.
    const same = this.sending.find((s) => s.send === send && replaceEqualDeep(s.vars, vars) === s.vars);
    if (same) return same.answer as Promise<T>;
    const mine: Sending = { send, vars, answer: start() };
    this.sending.push(mine);
    const done = () => { this.sending = this.sending.filter((s) => s !== mine); };
    mine.answer.then(done, done);
    return mine.answer as Promise<T>;
  }
}
