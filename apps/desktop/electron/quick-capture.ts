import type { GlobalShortcut } from 'electron';

export function createQuickCaptureShortcut(shortcuts: Pick<GlobalShortcut, 'register' | 'unregister'>, focus: () => void) {
  let active = '';
  return (accelerator: string) => {
    if (accelerator === active) return;
    if (accelerator) {
      let registered: boolean;
      try { registered = shortcuts.register(accelerator, focus); }
      catch { throw new Error('全局快捷键格式无效，请选择其他组合。'); }
      if (!registered) throw new Error('全局快捷键不可用，可能已被占用。请选择其他组合。');
    }
    if (active) shortcuts.unregister(active);
    active = accelerator;
  };
}
