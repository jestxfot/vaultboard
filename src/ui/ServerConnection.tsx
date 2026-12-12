import { createSignal, Show } from 'solid-js';
import { desktop } from '../io/desktop.ts';

export function ServerConnection(props: { onBack?: () => void }) {
  const [busy, setBusy] = createSignal(false);
  const [status, setStatus] = createSignal('');
  const [target, setTarget] = createSignal(desktop ? localStorage.getItem('vaultboard:ssh') ?? '' : '');
  async function connect() {
    if (!desktop || busy()) return;
    setBusy(true);
    setStatus('Подключаюсь…');
    try {
      await desktop.openServer(target().trim());
      localStorage.setItem('vaultboard:ssh', target().trim());
      setStatus('Доски сервера открыты в отдельном окне');
    } catch (err) {
      setStatus((err as Error).message.replace(/^Error invoking remote method .*?: Error: /, ''));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form class="setup-step" onSubmit={(e) => { e.preventDefault(); void connect(); }}>
      <div class="step-head small">Доски на сервере</div>
      <div class="step-note">
        Запусти vaultboard на сервере на порту 5180. Укажи адрес или имя из конфигурации SSH.
        Нужен вход без запроса пароля.
      </div>
      <div class="settings-row">
        <input class="setup-input" aria-label="Адрес SSH" placeholder="user@debian" value={target()} disabled={busy()} onInput={(e) => setTarget(e.currentTarget.value)} />
        <button class="setup-start" disabled={busy() || !target().trim()}>Подключиться</button>
      </div>
      <Show when={status()}><div class="step-note" role="status">{status()}</div></Show>
      <Show when={props.onBack}>
        <footer class="setup-foot">
          <span class="step-note">Доски откроются в отдельном окне. Изменения сохраняются на сервере.</span>
          <button type="button" class="soft-btn" disabled={busy()} onClick={() => props.onBack!()}>Назад</button>
        </footer>
      </Show>
    </form>
  );
}
