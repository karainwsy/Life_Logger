$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

public static class JournalForegroundEvents {
    const uint Foreground = 0x0003;
    const uint NameChange = 0x800C;
    delegate void WinEventProc(IntPtr hook, uint evt, IntPtr hwnd, int obj, int child, uint thread, uint time);
    static readonly WinEventProc Callback = Changed;

    [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint first, uint last, IntPtr module, WinEventProc callback, uint pid, uint tid, uint flags);
    [DllImport("user32.dll")] static extern bool UnhookWinEvent(IntPtr hook);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();

    static void Changed(IntPtr hook, uint evt, IntPtr hwnd, int obj, int child, uint thread, uint time) {
        if (hwnd == IntPtr.Zero || hwnd != GetForegroundWindow()) return;
        if (evt == NameChange && (obj != 0 || child != 0)) return;
        Console.WriteLine("change");
    }
    public static void Run() {
        // Out-of-context notifications. Register the two event IDs individually.
        var focus = SetWinEventHook(Foreground, Foreground, IntPtr.Zero, Callback, 0, 0, 2);
        var title = SetWinEventHook(NameChange, NameChange, IntPtr.Zero, Callback, 0, 0, 2);
        try {
            if (focus == IntPtr.Zero || title == IntPtr.Zero) throw new InvalidOperationException();
            // EOF also stops the helper if the Electron parent disappears.
            var owner = new Thread(() => { Console.In.ReadToEnd(); Environment.Exit(0); });
            owner.IsBackground = true;
            owner.Start();
            Console.WriteLine("ready");
            Application.Run();
        } finally {
            if (focus != IntPtr.Zero) UnhookWinEvent(focus);
            if (title != IntPtr.Zero) UnhookWinEvent(title);
        }
    }
}
'@
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
[JournalForegroundEvents]::Run()
