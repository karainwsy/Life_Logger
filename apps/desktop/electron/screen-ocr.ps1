# Loaded by the Windows PowerShell helper. Images and OCR streams stay in memory.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Text;
using System.Runtime.InteropServices;
public class JournalWindow {
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int left, top, right, bottom; }
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int length);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr hwnd, out Rect rect);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hwnd, IntPtr dc, uint flags);
  [DllImport("user32.dll")] public static extern bool GetWindowDisplayAffinity(IntPtr hwnd, out uint affinity);

  public static byte[] ContentGrid(Bitmap bitmap) {
    using (var thumb = new Bitmap(96, 64)) {
      using (var g = Graphics.FromImage(thumb)) {
        g.InterpolationMode = InterpolationMode.HighQualityBilinear;
        g.DrawImage(bitmap, 0, 0, thumb.Width, thumb.Height);
      }
      var grid = new byte[thumb.Width * thumb.Height];
      for (int y = 0; y < thumb.Height; y++)
        for (int x = 0; x < thumb.Width; x++) {
          var p = thumb.GetPixel(x, y);
          grid[y * thumb.Width + x] = (byte)((77*p.R + 150*p.G + 29*p.B) >> 8);
        }
      return grid;
    }
  }

  public static bool ContentChanged(byte[] grid, string previous) {
    if (String.IsNullOrEmpty(previous)) return true;
    var baseline = Convert.FromBase64String(previous);
    if (baseline.Length != grid.Length) return true;
    int changed = 0;
    for (int i = 0; i < grid.Length; i++)
      if (Math.Abs(grid[i] - baseline[i]) >= 9 && ++changed >= 12) return true;
    return false;
  }
}
'@

function Wait-Operation($operation, [type]$type) {
  $method = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation' + [char]96 + '1'
  } | Select-Object -First 1
  $task = $method.MakeGenericMethod($type).Invoke($null, @($operation))
  $task.GetAwaiter().GetResult()
}

function Read-JournalBitmap($bitmap) {
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  if (!$engine) { throw 'NO_OCR_LANGUAGE' }
  $stream = New-Object IO.MemoryStream
  try {
    $bitmap.Save($stream, [Drawing.Imaging.ImageFormat]::Png)
    $stream.Position = 0
    $random = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($stream)
    $decoder = Wait-Operation ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($random)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $software = Wait-Operation ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $result = Wait-Operation ($engine.RecognizeAsync($software)) ([Windows.Media.Ocr.OcrResult])
    $text = ($result.Lines | ForEach-Object { $_.Text }) -join [Environment]::NewLine
    if ($text.Length -gt 16000) { return $text.Substring(0, 4000) + [Environment]::NewLine + $text.Substring($text.Length - 12000) }
    return $text
  } finally {
    if ($software) { $software.Dispose() }
    if ($random) { $random.Dispose() }
    $stream.Dispose()
  }
}

function Test-JournalTarget($handle, $target) {
  if ([JournalWindow]::GetForegroundWindow() -ne $handle) { return $false }
  [uint32]$processId = 0
  [void][JournalWindow]::GetWindowThreadProcessId($handle, [ref]$processId)
  $title = New-Object Text.StringBuilder 32768
  [void][JournalWindow]::GetWindowText($handle, $title, $title.Capacity)
  return ($processId -eq $target.processId -and $title.ToString().Trim() -ceq $target.windowTitle)
}

function Read-JournalWindow($target, [string]$previous) {
  [void][JournalWindow]::SetProcessDPIAware()
  $handle = [IntPtr]([long]$target.windowId)
  if (!(Test-JournalTarget $handle $target)) { return '' }
  [uint32]$affinity = 0
  if ([JournalWindow]::GetWindowDisplayAffinity($handle, [ref]$affinity) -and $affinity -ne 0) { return '' }
  $rect = New-Object JournalWindow+Rect
  if (![JournalWindow]::GetClientRect($handle, [ref]$rect)) { return '' }
  $width = $rect.right; $height = $rect.bottom
  if ($width -lt 1 -or $height -lt 1 -or [long]$width * $height -gt 20000000) { return '' }
  $bitmap = New-Object Drawing.Bitmap $width, $height, ([Drawing.Imaging.PixelFormat]::Format32bppRgb)
  try {
    $graphics = [Drawing.Graphics]::FromImage($bitmap)
    try {
      $dc = $graphics.GetHdc()
      try { $ok = [JournalWindow]::PrintWindow($handle, $dc, 3) }
      finally { $graphics.ReleaseHdc($dc) }
    } finally { $graphics.Dispose() }
    if (!$ok -or !(Test-JournalTarget $handle $target)) { return '' }
    $grid = [JournalWindow]::ContentGrid($bitmap)
    if (![JournalWindow]::ContentChanged($grid, $previous)) { return @{ unchanged = $true } }
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $null = [Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
    $null = [Windows.Graphics.Imaging.SoftwareBitmap,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
    $null = [Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
    $null = [Windows.Media.Ocr.OcrResult,Windows.Foundation,ContentType=WindowsRuntime]
    $max = [Math]::Min(2400, [Windows.Media.Ocr.OcrEngine]::MaxImageDimension)
    $ratio = $max / [double][Math]::Max($width, $height)
    if ($ratio -lt 1) {
      $small = New-Object Drawing.Bitmap $bitmap, ([int][Math]::Max(1,$width*$ratio)), ([int][Math]::Max(1,$height*$ratio))
      try { $text = Read-JournalBitmap $small } finally { $small.Dispose() }
    } else {
      $text = Read-JournalBitmap $bitmap
    }
    return @{ fingerprint = [Convert]::ToBase64String($grid); text = $text }
  } finally { $bitmap.Dispose() }
}
