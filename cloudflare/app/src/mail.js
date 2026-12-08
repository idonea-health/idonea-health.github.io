// Sending the code. One small function, so the provider can be swapped.
// Cloudflare Email Service (Email Sending) Workers binding: env.EMAIL.send({from, to, subject, text, html}).
// Docs: https://developers.cloudflare.com/email-service/api/send-emails/workers-api/

export function parseFrom(value) {
  const m = /^\s*(.*?)\s*<([^<>]+)>\s*$/.exec(value || "");
  return m ? { email: m[2], name: m[1].replace(/^"|"$/g, "") } : String(value || "").trim();
}

export function buildMessage(env, to, code) {
  const text = [
    `Your Kylo sign-in code is ${code}`,
    "",
    "It expires in 10 minutes.",
    "",
    "If you didn't ask for this, you can ignore this email.",
    "",
    "Kylo Health",
  ].join("\n");
  const html = `<!DOCTYPE html>
<html lang="en"><body style="margin:0;padding:0;background:#F3F5F1;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F3F5F1;"><tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:440px;background:#FFFFFF;border:1px solid #CDD2CA;border-radius:6px;">
<tr><td style="padding:28px 24px;font-family:Helvetica,Arial,sans-serif;color:#22201E;">
<p style="margin:0 0 6px;font-size:20px;font-weight:600;">Your Kylo sign-in code</p>
<p style="margin:0 0 20px;font-size:14px;color:#52554F;">Enter this code to finish signing in.</p>
<p style="margin:0 0 20px;font-size:34px;font-weight:600;letter-spacing:6px;font-variant-numeric:tabular-nums;font-family:Menlo,Consolas,'Courier New',monospace;">${code}</p>
<p style="margin:0 0 8px;font-size:14px;">It expires in 10 minutes.</p>
<p style="margin:0;font-size:13px;color:#52554F;">If you didn't ask for this, you can ignore this email.</p>
</td></tr></table>
<p style="margin:16px 0 0;font-family:Helvetica,Arial,sans-serif;font-size:12px;color:#5C5F59;">Kylo Health</p>
</td></tr></table></body></html>`;
  return { from: parseFrom(env.MAIL_FROM), to, subject: `Your Kylo sign-in code: ${code}`, text, html };
}

// Local runs only: DEV_MAIL=log prints the code to the console instead of sending. Production never sets it.
export async function sendCode(env, to, code) {
  if (env.DEV_MAIL === "log") {
    console.log("DEV_MAIL " + JSON.stringify({ to, code }));
    return;
  }
  if (!env.EMAIL) throw Object.assign(new Error("no mail binding"), { code: "E_NO_BINDING" });
  await env.EMAIL.send(buildMessage(env, to, code));
}
