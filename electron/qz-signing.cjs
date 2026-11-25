const { createSign } = require("node:crypto");
const { readFile } = require("node:fs/promises");
const { isAbsolute, resolve } = require("node:path");

function resolvePath(baseDir, value, fallback) {
  const raw = String(value || fallback || "").trim();
  if (!raw) return "";
  return isAbsolute(raw) ? raw : resolve(baseDir, raw);
}

function getQzPaths(baseDir = process.cwd()) {
  return {
    privateKeyPath: resolvePath(baseDir, process.env.QZ_PRIVATE_KEY_PATH, "./certs/private-key.pem"),
    certificatePath: resolvePath(baseDir, process.env.QZ_CERTIFICATE_PATH, "./certs/digital-certificate.txt"),
  };
}

async function readCertificate(baseDir = process.cwd()) {
  const { certificatePath } = getQzPaths(baseDir);
  try {
    return await readFile(certificatePath, "utf8");
  } catch (error) {
    const detail = error && error.code === "ENOENT" ? "ficheiro não encontrado" : String(error?.message || error);
    throw new Error(`Certificado QZ não encontrado em ${certificatePath}: ${detail}`);
  }
}

async function signPayload(payload, baseDir = process.cwd()) {
  const { privateKeyPath } = getQzPaths(baseDir);
  let key;
  try {
    key = await readFile(privateKeyPath, "utf8");
  } catch (error) {
    const detail = error && error.code === "ENOENT" ? "ficheiro não encontrado" : String(error?.message || error);
    throw new Error(`Chave privada QZ não encontrada em ${privateKeyPath}: ${detail}`);
  }
  const data = typeof payload === "string" ? payload : String(payload ?? "");
  const signer = createSign("SHA512");
  signer.update(data);
  signer.end();
  return signer.sign(key, "base64");
}

async function getQzStatus(baseDir = process.cwd()) {
  const { privateKeyPath, certificatePath } = getQzPaths(baseDir);
  const status = { ok: false, privateKeyPath, certificatePath, reason: "" };
  try {
    await readFile(privateKeyPath, "utf8");
  } catch {
    status.reason = "QZ não assinado: chave privada não encontrada.";
    return status;
  }
  try {
    await readFile(certificatePath, "utf8");
  } catch {
    status.reason = "QZ não assinado: certificado não encontrado.";
    return status;
  }
  status.ok = true;
  return status;
}

async function readJsonBody(req, limitBytes = 64 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limitBytes) throw new Error("Pedido demasiado grande.");
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};
  return JSON.parse(text);
}

async function handleQzRequest(req, res, baseDir = process.cwd(), corsHeaders = {}) {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const pathname = url.pathname.replace(/\/+$/, "") || "/";

  if (req.method === "GET" && (pathname === "/qz/digital-certificate.txt" || pathname === "/api/qz/certificate")) {
    try {
      const cert = await readCertificate(baseDir);
      res.writeHead(200, { ...corsHeaders, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      res.end(cert);
    } catch (error) {
      res.writeHead(404, { ...corsHeaders, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ ok: false, error: error.message || String(error) }));
    }
    return true;
  }

  if (req.method === "GET" && pathname === "/api/qz/status") {
    const status = await getQzStatus(baseDir);
    res.writeHead(status.ok ? 200 : 503, { ...corsHeaders, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify(status));
    return true;
  }

  if (req.method === "POST" && pathname === "/api/qz/sign") {
    try {
      const body = await readJsonBody(req);
      const toSign = body?.toSign ?? body?.data ?? body?.request ?? body?.payload;
      if (typeof toSign !== "string") {
        res.writeHead(400, { ...corsHeaders, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ ok: false, error: "Campo 'toSign' (string) é obrigatório." }));
        return true;
      }
      const signature = await signPayload(toSign, baseDir);
      res.writeHead(200, { ...corsHeaders, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ ok: true, signature }));
    } catch (error) {
      const message = error.message || String(error);
      const missingKey = /Chave privada QZ não encontrada/.test(message);
      res.writeHead(missingKey ? 503 : 400, { ...corsHeaders, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ ok: false, error: message }));
    }
    return true;
  }

  if (req.method === "OPTIONS" && (pathname.startsWith("/api/qz") || pathname === "/qz/digital-certificate.txt")) {
    res.writeHead(204, { ...corsHeaders, "Cache-Control": "no-store" });
    res.end();
    return true;
  }

  return false;
}

module.exports = { getQzPaths, readCertificate, signPayload, getQzStatus, handleQzRequest };
