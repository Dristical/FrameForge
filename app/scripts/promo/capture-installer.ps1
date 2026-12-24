# Runs the real FrameForge installer and captures only its window (PrintWindow, never the
# desktop) on each page, pressing the default button to move on. Frames go to -Out as
# NNN-<page>.png with a frames.json timing list. Leaves FrameForge installed (per user).
param([Parameter(Mandatory)] [string]$Setup, [Parameter(Mandatory)] [string]$Out)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class W {
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint f);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr h, int id);
  [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  public struct RECT { public int L, T, R, B; }
}
'@
New-Item -ItemType Directory -Force $Out | Out-Null
$script:n = 0
$frames = New-Object System.Collections.ArrayList
function Save-Frame([IntPtr]$h, [string]$label) {
  $r = New-Object W+RECT; [W]::GetWindowRect($h, [ref]$r) | Out-Null
  $bmp = New-Object System.Drawing.Bitmap ($r.R - $r.L), ($r.B - $r.T)
  $g = [System.Drawing.Graphics]::FromImage($bmp); $dc = $g.GetHdc()
  [W]::PrintWindow($h, $dc, 2) | Out-Null
  $g.ReleaseHdc($dc); $g.Dispose()
  $file = Join-Path $Out ('{0:D3}-{1}.png' -f $script:n, $label); $script:n++
  $bmp.Save($file, [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
  [void]$frames.Add(@{ file = (Split-Path $file -Leaf); label = $label; t = [DateTime]::Now.ToString('o') })
}
function Get-Title([IntPtr]$h) { $sb = New-Object System.Text.StringBuilder 256; [W]::GetWindowText($h, $sb, 256) | Out-Null; $sb.ToString() }
function Press-Next([IntPtr]$h) { [W]::PostMessage($h, 0x0111, [IntPtr]1, [IntPtr]::Zero) | Out-Null } # WM_COMMAND IDOK

$p = Start-Process -FilePath $Setup -PassThru
$h = [IntPtr]::Zero
for ($i = 0; $i -lt 100 -and $h -eq [IntPtr]::Zero; $i++) { Start-Sleep -Milliseconds 300; $p.Refresh(); $h = $p.MainWindowHandle }
if ($h -eq [IntPtr]::Zero) { throw 'Installer window not found' }
Start-Sleep -Milliseconds 1200
Save-Frame $h 'licence'; Start-Sleep -Milliseconds 400; Press-Next $h
Start-Sleep -Milliseconds 1200
Save-Frame $h 'who'; Start-Sleep -Milliseconds 400; Press-Next $h
Start-Sleep -Milliseconds 1200
Save-Frame $h 'folder'; Start-Sleep -Milliseconds 400; Press-Next $h
# Installing: capture the progress page until the Next/Finish button is enabled again.
Start-Sleep -Milliseconds 300
for ($i = 0; $i -lt 400; $i++) {
  Save-Frame $h 'installing'
  Start-Sleep -Milliseconds 250
  if ([W]::IsWindowEnabled([W]::GetDlgItem($h, 1)) -and $i -gt 3) { break }
}
Start-Sleep -Milliseconds 800
Save-Frame $h 'finish'
# Untick "Run FrameForge" is not needed: we close the app if it starts.
Press-Next $h
$p.WaitForExit(30000) | Out-Null
Start-Sleep -Seconds 3
Get-Process FrameForge -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$env:LOCALAPPDATA\Programs\FrameForge\*" } | Stop-Process -Force
$frames | ConvertTo-Json | Out-File -Encoding utf8 (Join-Path $Out 'frames.json')
"Captured $($frames.Count) frames; installed to $env:LOCALAPPDATA\Programs\FrameForge"
