param([Parameter(Mandatory=$true)][string]$Payload)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class MyAIInput {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
  [DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll", SetLastError=true)] public static extern uint SendInput(uint count, INPUT[] inputs, int size);
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public UNION data; }
  [StructLayout(LayoutKind.Explicit)] public struct UNION {
    [FieldOffset(0)] public MOUSE mouse; [FieldOffset(0)] public KEYBOARD keyboard;
  }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSE { public int x,y; public uint data,flags,time; public UIntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBOARD { public ushort key,scan; public uint flags,time; public UIntPtr extra; }
  public static void Text(string text) {
    foreach(char c in text) {
      INPUT down=new INPUT(); down.type=1; down.data.keyboard.scan=c; down.data.keyboard.flags=4;
      INPUT up=down; up.data.keyboard.flags=6;
      if(SendInput(2,new INPUT[]{down,up},Marshal.SizeOf(typeof(INPUT)))!=2) throw new Exception("Windows refused input (the target may be elevated).");
    }
  }
}
'@
[MyAIInput]::SetProcessDPIAware() | Out-Null
$a = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Payload)) | ConvertFrom-Json
$size = [Windows.Forms.SystemInformation]::PrimaryMonitorSize
function Move-MyAIMouse($x, $y) {
  if ($x -lt 0 -or $y -lt 0 -or $x -ge $a.captureWidth -or $y -ge $a.captureHeight) { throw 'Coordinates outside screenshot' }
  [MyAIInput]::SetCursorPos([int]($x*$size.Width/$a.captureWidth),[int]($y*$size.Height/$a.captureHeight)) | Out-Null
}
function Mouse-MyAI($flags, $data=0) { [MyAIInput]::mouse_event($flags,0,0,[uint32]$data,[UIntPtr]::Zero) }
switch ($a.action) {
  'click' { Move-MyAIMouse $a.x $a.y; Mouse-MyAI 2; Mouse-MyAI 4 }
  'double_click' { Move-MyAIMouse $a.x $a.y; Mouse-MyAI 2; Mouse-MyAI 4; Start-Sleep -Milliseconds 80; Mouse-MyAI 2; Mouse-MyAI 4 }
  'right_click' { Move-MyAIMouse $a.x $a.y; Mouse-MyAI 8; Mouse-MyAI 16 }
  'type' { if ($a.text.Length -gt 10000) { throw 'Text limit exceeded' }; [MyAIInput]::Text([string]$a.text) }
  'scroll' {
    Move-MyAIMouse $a.x $a.y
    $amount=[int][Math]::Max(-20,[Math]::Min(20,$a.amount))*120
    $unsigned=[BitConverter]::ToUInt32([BitConverter]::GetBytes([int]$amount),0)
    Mouse-MyAI 2048 $unsigned
  }
  'drag' {
    Move-MyAIMouse $a.x $a.y; Mouse-MyAI 2
    try { for ($i=1; $i -le 15; $i++) { Move-MyAIMouse ($a.x+($a.endX-$a.x)*$i/15) ($a.y+($a.endY-$a.y)*$i/15); Start-Sleep -Milliseconds 20 } }
    finally { Mouse-MyAI 4 }
  }
  'hotkey' {
    $keys=@{ CTRL=17; SHIFT=16; ALT=18; WIN=91; ENTER=13; ESC=27; TAB=9; SPACE=32; BACKSPACE=8; DELETE=46; UP=38; DOWN=40; LEFT=37; RIGHT=39; HOME=36; END=35; PAGEUP=33; PAGEDOWN=34 }
    $codes=@()
    foreach ($k in $a.keys) {
      $key=([string]$k).ToUpperInvariant()
      if ($keys.ContainsKey($key)) { $codes += $keys[$key] }
      elseif ($key -match '^[A-Z0-9]$') { $codes += [int][char]$key }
      elseif ($key -match '^F([1-9]|1[0-2])$') { $codes += 111+[int]$Matches[1] }
      else { throw 'Unsupported hotkey' }
    }
    if ($codes.Count -lt 1 -or $codes.Count -gt 5) { throw 'Use one to five hotkeys' }
    try { foreach ($code in $codes) { [MyAIInput]::keybd_event([byte]$code,0,0,[UIntPtr]::Zero) } }
    finally { [Array]::Reverse($codes); foreach ($code in $codes) { [MyAIInput]::keybd_event([byte]$code,0,2,[UIntPtr]::Zero) } }
  }
  default { throw 'Unsupported desktop action' }
}
Write-Output 'Windows input sent. Inspect a new screenshot to verify the result.'
