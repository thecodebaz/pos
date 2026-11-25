const { spawn } = require("node:child_process");

const RAW_PRINTER_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
$OutputEncoding = [Console]::OutputEncoding
$name = $env:POS_PRINTER_NAME
if ([string]::IsNullOrWhiteSpace($name)) { throw 'Nome da impressora não configurado.' }
$b64 = [Console]::In.ReadToEnd().Trim()
if ([string]::IsNullOrWhiteSpace($b64)) { throw 'Não há dados para imprimir.' }
$bytes = [Convert]::FromBase64String($b64)

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class PosRawPrinter {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct DOCINFO {
    [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
    [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
    [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
  }

  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool OpenPrinter(string pPrinterName, out IntPtr phPrinter, IntPtr pDefault);

  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool StartDocPrinter(IntPtr hPrinter, int level, ref DOCINFO di);

  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool StartPagePrinter(IntPtr hPrinter);

  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);

  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool EndPagePrinter(IntPtr hPrinter);

  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool EndDocPrinter(IntPtr hPrinter);

  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool ClosePrinter(IntPtr hPrinter);
}
"@

function Fail($message) {
  $code = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
  throw "$message (código Win32 $code)"
}

$handle = [IntPtr]::Zero
if (-not [PosRawPrinter]::OpenPrinter($name, [ref]$handle, [IntPtr]::Zero)) { Fail 'Não foi possível abrir a impressora' }

try {
  $doc = New-Object 'PosRawPrinter+DOCINFO'
  $doc.pDocName = $env:POS_PRINTER_DOC
  $doc.pDataType = 'RAW'

  if (-not [PosRawPrinter]::StartDocPrinter($handle, 1, [ref]$doc)) { Fail 'Não foi possível iniciar o documento' }
  try {
    if (-not [PosRawPrinter]::StartPagePrinter($handle)) { Fail 'Não foi possível iniciar a página' }
    try {
      # Escrita em série: cada bloco só é enviado depois do anterior terminar.
      $chunkSize = 8192
      $offset = 0
      while ($offset -lt $bytes.Length) {
        $count = [Math]::Min($chunkSize, $bytes.Length - $offset)
        $pointer = [Runtime.InteropServices.Marshal]::AllocHGlobal($count)
        try {
          [Runtime.InteropServices.Marshal]::Copy($bytes, $offset, $pointer, $count)
          $written = 0
          if (-not [PosRawPrinter]::WritePrinter($handle, $pointer, $count, [ref]$written)) { Fail 'Falha ao enviar dados para a impressora' }
          if ($written -ne $count) { throw "Escrita parcial: $written de $count bytes" }
          $offset += $written
        } finally {
          [Runtime.InteropServices.Marshal]::FreeHGlobal($pointer)
        }
      }
    } finally {
      [void][PosRawPrinter]::EndPagePrinter($handle)
    }
  } finally {
    [void][PosRawPrinter]::EndDocPrinter($handle)
  }
} finally {
  [void][PosRawPrinter]::ClosePrinter($handle)
}
`;

function runPowerShell(script, { env = {}, input = "" } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
      windowsHide: true,
      env: { ...process.env, ...env },
      stdio: ["pipe", "ignore", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.once("error", reject);
    child.once("close", (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      const detail = stderr.trim().split(/\r?\n/)[0] || `PowerShell terminou com código ${code}.`;
      reject(new Error(detail));
    });
    child.stdin.once("error", () => undefined);
    child.stdin.end(input);
  });
}

/** Envia bytes RAW para uma fila do spooler do Windows, sem passar pelo driver GDI. */
function printRawWindows(printerName, buffer, docName = "Recibo POS Codebaz") {
  return runPowerShell(RAW_PRINTER_SCRIPT, {
    env: { POS_PRINTER_NAME: printerName, POS_PRINTER_DOC: docName },
    input: buffer.toString("base64"),
  });
}

/** Lista as filas de impressão visíveis para o utilizador actual. */
async function listWindowsPrinters() {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", "Get-Printer | Select-Object -ExpandProperty Name"],
      { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.once("error", reject);
    child.once("close", (code) => {
      if (code !== 0) {
        reject(new Error(stderr.trim() || `Não foi possível listar impressoras (código ${code}).`));
        return;
      }
      const names = stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b, "pt"));
      resolve(names);
    });
  });
}

module.exports = { printRawWindows, listWindowsPrinters };
