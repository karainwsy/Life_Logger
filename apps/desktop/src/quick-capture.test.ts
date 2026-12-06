import { expect, it, vi } from 'vitest';
import { createQuickCaptureShortcut } from '../electron/quick-capture';

it('keeps the working binding on conflict, swaps it on success and releases it on disable or exit', () => {
  const register = vi.fn((_key: string, _focus: () => void) => true);
  const unregister = vi.fn();
  const focus = vi.fn();
  const set = createQuickCaptureShortcut({ register, unregister }, focus);
  set('');
  expect(register).not.toHaveBeenCalled();
  set('Alt+Shift+L');
  set('Alt+Shift+L');
  expect(register).toHaveBeenCalledTimes(1);
  register.mock.calls[0][1]();
  expect(focus).toHaveBeenCalledOnce();
  register.mockReturnValueOnce(false);
  expect(() => set('Alt+Shift+J')).toThrow('占用');
  register.mockImplementationOnce(() => { throw new Error('invalid accelerator'); });
  expect(() => set('invalid')).toThrow('格式无效');
  expect(unregister).not.toHaveBeenCalled();
  set('Alt+Shift+J');
  set('');
  set('');
  expect(unregister.mock.calls).toEqual([['Alt+Shift+L'], ['Alt+Shift+J']]);
});
