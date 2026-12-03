import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import bcrypt from "bcryptjs";
import Database from "better-sqlite3";

const work = await mkdtemp(path.join(tmpdir(), "assets-password-reset-"));
const databasePath = path.join(work, "assets.sqlite");
const appPort = 46000 + Math.floor(Math.random() * 400);
const smtpPort = 46400 + Math.floor(Math.random() * 400);
const origin = `http://127.0.0.1:${appPort}`;
const messages = [];

const smtp = net.createServer((socket) => {
  socket.setEncoding("utf8");
  socket.write("220 localhost test smtp\r\n");
  let buffer = "";
  let data = false;
  socket.on("data", (chunk) => {
    buffer += chunk;
    while (true) {
      if (data) {
        const end = buffer.indexOf("\r\n.\r\n");
        if (end < 0) return;
        messages.push(buffer.slice(0, end));
        buffer = buffer.slice(end + 5);
        data = false;
        socket.write("250 accepted\r\n");
        continue;
      }
      const end = buffer.indexOf("\r\n");
      if (end < 0) return;
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      if (/^(EHLO|HELO)/i.test(line)) socket.write("250-localhost\r\n250 AUTH PLAIN LOGIN\r\n");
      else if (/^AUTH/i.test(line)) socket.write("235 authenticated\r\n");
      else if (/^DATA/i.test(line)) { data = true; socket.write("354 end with dot\r\n"); }
      else if (/^QUIT/i.test(line)) socket.end("221 bye\r\n");
      else socket.write("250 ok\r\n");
    }
  });
});
await new Promise((resolve) => smtp.listen(smtpPort, "127.0.0.1", resolve));

const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "-p", String(appPort), "-H", "127.0.0.1"], {
  cwd: process.cwd(),
  env: {
    ...process.env,
    AUTH_SECRET: "password-reset-smoke-secret-32-characters",
    ASSETS_ADMIN_EMAIL: "admin@example.test",
    ASSETS_ADMIN_PASSWORD: "Admin-Password-7!",
    ASSETS_DB_PATH: databasePath,
    NEXT_PUBLIC_APP_URL: origin,
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: String(smtpPort),
    SMTP_USER: "smtp-user",
    SMTP_PASS: "smtp-pass",
    SMTP_AUTH: "false",
    SMTP_REQUIRE_TLS: "false",
    SMTP_FROM: "assets@example.test",
  },
  stdio: ["ignore", "ignore", "inherit"],
});

async function waitForServer() {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try { if ((await fetch(`${origin}/login`)).ok) return; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Test server did not start.");
}

async function login(email, password) {
  return fetch(`${origin}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ email, password }),
  });
}

try {
  await waitForServer();
  const adminLogin = await login("admin@example.test", "Admin-Password-7!");
  assert.equal(adminLogin.status, 200);
  const adminCookie = adminLogin.headers.get("set-cookie")?.split(";")[0];
  assert.ok(adminCookie);

  const database = new Database(databasePath);
  const companyId = database.prepare("select id from companies").pluck().get();
  const now = new Date().toISOString();
  database.prepare(`insert into users
    (id,company_id,first_name,last_name,email,role,status,password_hash,must_change_password,email_verified_at,created_at,updated_at)
    values ('forgotten',?,'Forgotten','User','forgotten@example.test','read_only','active',?,0,?,?,?)`)
    .run(companyId, bcrypt.hashSync("Old-Password-7!", 4), now, now, now);
  database.close();

  const oldLogin = await login("forgotten@example.test", "Old-Password-7!");
  assert.equal(oldLogin.status, 200);
  const oldCookie = oldLogin.headers.get("set-cookie")?.split(";")[0];
  assert.ok(oldCookie);

  const send = await fetch(`${origin}/api/users`, {
    method: "POST",
    headers: { "content-type": "application/json", origin, cookie: adminCookie },
    body: JSON.stringify({ action: "sendPasswordReset", userId: "forgotten" }),
  });
  assert.equal(send.status, 201);
  assert.equal(messages.length, 1);
  const email = messages[0].replace(/=\r?\n/g, "").replaceAll("=3D", "=");
  const token = email.match(/reset-password\?token=([a-f0-9]{64})/)?.[1];
  assert.ok(token);

  const weak = await fetch(`${origin}/api/auth/reset-password`, {
    method: "POST", headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ token, newPassword: "weak", confirmPassword: "weak" }),
  });
  assert.equal(weak.status, 400);

  const reset = await fetch(`${origin}/api/auth/reset-password`, {
    method: "POST", headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ token, newPassword: "New-Password-9!", confirmPassword: "New-Password-9!" }),
  });
  assert.equal(reset.status, 200);
  assert.equal((await fetch(`${origin}/api/assets`, { headers: { cookie: oldCookie } })).status, 401);
  assert.equal((await login("forgotten@example.test", "Old-Password-7!")).status, 401);
  assert.equal((await login("forgotten@example.test", "New-Password-9!")).status, 200);
  assert.equal((await fetch(`${origin}/api/auth/reset-password`, {
    method: "POST", headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ token, newPassword: "Another-Password-8!", confirmPassword: "Another-Password-8!" }),
  })).status, 400);

  const forgot = await fetch(`${origin}/api/auth/reset-password`, {
    method: "POST", headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ action: "request", email: "forgotten@example.test" }),
  });
  assert.equal(forgot.status, 200);
  assert.match((await forgot.json()).message, /If an eligible account exists/);
  assert.equal(messages.length, 2);
  const selfServiceEmail = messages[1].replace(/=\r?\n/g, "").replaceAll("=3D", "=");
  const selfServiceToken = selfServiceEmail.match(/reset-password\?token=([a-f0-9]{64})/)?.[1];
  assert.ok(selfServiceToken);
  const unknown = await fetch(`${origin}/api/auth/reset-password`, {
    method: "POST", headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ action: "request", email: "unknown@example.test" }),
  });
  assert.equal(unknown.status, 200);
  assert.equal(messages.length, 2);
  assert.equal((await fetch(`${origin}/api/auth/reset-password`, {
    method: "POST", headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ token: selfServiceToken, newPassword: "Self-Service-Password-8!", confirmPassword: "Self-Service-Password-8!" }),
  })).status, 200);

  const pendingDatabase = new Database(databasePath);
  pendingDatabase.prepare(`insert into users
    (id,company_id,first_name,last_name,email,role,status,password_hash,must_change_password,email_verified_at,created_at,updated_at)
    values ('pending',?,'Pending','User','pending@example.test','read_only','active',?,1,null,?,?)`)
    .run(companyId, bcrypt.hashSync("Temporary-Password-7!", 4), now, now);
  pendingDatabase.close();

  const setup = await fetch(`${origin}/api/users`, {
    method: "POST",
    headers: { "content-type": "application/json", origin, cookie: adminCookie },
    body: JSON.stringify({ action: "resendVerification", userId: "pending", invitationDelivery: "manual" }),
  });
  assert.equal(setup.status, 201);
  const setupToken = new URL((await setup.json()).setupUrl).searchParams.get("token");
  assert.ok(setupToken);

  const pendingSend = await fetch(`${origin}/api/users`, {
    method: "POST",
    headers: { "content-type": "application/json", origin, cookie: adminCookie },
    body: JSON.stringify({ action: "sendPasswordReset", userId: "pending" }),
  });
  assert.equal(pendingSend.status, 201);
  assert.equal(messages.length, 3);
  const pendingEmail = messages[2].replace(/=\r?\n/g, "").replaceAll("=3D", "=");
  const pendingToken = pendingEmail.match(/reset-password\?token=([a-f0-9]{64})/)?.[1];
  assert.ok(pendingToken);
  const pendingReset = await fetch(`${origin}/api/auth/reset-password`, {
    method: "POST", headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ token: pendingToken, newPassword: "Pending-New-Password-9!", confirmPassword: "Pending-New-Password-9!" }),
  });
  assert.equal(pendingReset.status, 200);
  assert.equal((await login("pending@example.test", "Pending-New-Password-9!")).status, 401);

  const checked = new Database(databasePath, { readonly: true });
  const pendingUser = checked.prepare("select password_hash, email_verified_at, status from users where id='pending'").get();
  assert.ok(bcrypt.compareSync("Pending-New-Password-9!", pendingUser.password_hash));
  assert.equal(pendingUser.email_verified_at, null);
  assert.equal(pendingUser.status, "active");
  assert.equal(checked.prepare("select count(*) from audit_logs where action='password_reset_sent' and target_id='pending'").pluck().get(), 1);
  assert.equal(checked.prepare("select count(*) from audit_logs where action='password_reset_completed' and actor_user_id='pending'").pluck().get(), 1);
  // "forgotten" is reset twice: once sent by the administrator (has an actor) and once self-service (no actor).
  assert.equal(checked.prepare("select count(*) from audit_logs where action='password_reset_sent' and target_id='forgotten' and actor_user_id is not null").pluck().get(), 1);
  assert.equal(checked.prepare("select count(*) from audit_logs where action='password_reset_sent' and target_id='forgotten' and actor_user_id is null").pluck().get(), 1);
  assert.equal(checked.prepare("select count(*) from audit_logs where action='password_reset_completed' and actor_user_id='forgotten'").pluck().get(), 2);
  checked.close();
  const oldSetup = await fetch(`${origin}/api/auth/verify-email`, {
    method: "POST", headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ token: setupToken, temporaryPassword: "Temporary-Password-7!" }),
  });
  assert.equal(oldSetup.status, 400);
  const newSetup = await fetch(`${origin}/api/auth/verify-email`, {
    method: "POST", headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ token: setupToken, temporaryPassword: "Pending-New-Password-9!" }),
  });
  assert.equal(newSetup.status, 200);
  assert.equal((await login("pending@example.test", "Pending-New-Password-9!")).status, 200);
  console.log("Administrator password-reset smoke test passed.");
} finally {
  if (process.platform === "win32") {
    try { execFileSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
  } else if (server.exitCode === null) {
    server.kill("SIGTERM");
    await new Promise((resolve) => server.once("exit", resolve));
  }
  await new Promise((resolve) => smtp.close(resolve));
  await new Promise((resolve) => setTimeout(resolve, 1000));
  await rm(work, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
}
