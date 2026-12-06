# Exercise the shipped OCR and PrintWindow path using only a test-owned window.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '../dist-electron/screen-ocr.ps1')
Add-Type -AssemblyName System.Windows.Forms
$form = New-Object Windows.Forms.Form
$form.Text = 'Life Logger OCR fixture'
$form.ClientSize = New-Object Drawing.Size 1440,800
$form.BackColor = [Drawing.Color]::White
$bodyText = ''
$reply = ''
$caretVisible = $false
$form.ShowInTaskbar = $false
$form.StartPosition = 'Manual'
$form.Location = New-Object Drawing.Point -25000,-25000
Add-Type 'using System; using System.Runtime.InteropServices; public class FixtureWindow { [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hwnd, int mode); }'
$form.Add_Paint({
  param($sender, $eventArgs)
  $font = New-Object Drawing.Font 'Arial',32
  $bodyFont = New-Object Drawing.Font 'Consolas',14
  try {
    $eventArgs.Graphics.DrawString('Journal screen fixture', $font, [Drawing.Brushes]::Black, 20, 50)
    $eventArgs.Graphics.DrawString($bodyText, $bodyFont, [Drawing.Brushes]::Black, 20, 110)
    $eventArgs.Graphics.DrawString($reply, $bodyFont, [Drawing.Brushes]::Black, 120, 550)
    if ($caretVisible) { $eventArgs.Graphics.FillRectangle([Drawing.Brushes]::Black, 30, 170, 2, 18) }
  } finally { $bodyFont.Dispose(); $font.Dispose() }
})
try {
  $fixtureHandle = $form.Handle
  [void][FixtureWindow]::ShowWindow($fixtureHandle, 4) # SW_SHOWNOACTIVATE, outside the desktop
  $form.Refresh()
  [Windows.Forms.Application]::DoEvents()
  $target = @{ windowId = $fixtureHandle.ToInt64().ToString(); processId = $PID; windowTitle = $form.Text }
  if (Test-JournalTarget $fixtureHandle $target) { throw 'A hidden fixture must not pass the foreground check' }
  function Test-JournalTarget($handle, $target) {
    return ($handle -eq $fixtureHandle -and $target.processId -eq $PID)
  }
  $result = Read-JournalWindow $target
  if ($result.text -notmatch 'Journal\s+screen') { throw 'Could not read the test-owned window' }
  if (!(Read-JournalWindow $target $result.fingerprint).unchanged) { throw 'A static window triggered OCR' }
  $caretVisible = $true
  $form.Refresh()
  if (!(Read-JournalWindow $target $result.fingerprint).unchanged) { throw 'A blinking caret triggered OCR' }
  $bodyText = 'return buildDailyReview(currentDate, activityClues);'
  $form.Refresh()
  $edited = Read-JournalWindow $target $result.fingerprint
  if ($edited.text -notmatch 'currentDate|activityClues') { throw "Code fixture failed. Unchanged=$($edited.unchanged); recognized=[$($edited.text)]" }
  if (!(Read-JournalWindow $target $edited.fingerprint).unchanged) { throw 'Edit was repeatedly recognized' }
  $reply = 'The latest reply describes the new tests.'
  $form.Refresh()
  $chat = Read-JournalWindow $target $edited.fingerprint
  # OCR language packs may insert spaces or punctuation inside English words.
  $letters = $chat.text -replace '[^a-zA-Z]', ''
  if ($letters -notmatch 'latestreply' -or $letters -notmatch 'newtests') { throw "Chat fixture failed. Unchanged=$($chat.unchanged); recognized=[$($chat.text)]" }
  'Windows capture passed: static window, caret, added code, new chat reply and updated baseline'
} finally { $form.Dispose() }
