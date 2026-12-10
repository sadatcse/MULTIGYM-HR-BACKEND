import { Injectable, Logger } from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import { LOGO_PNG_BASE64 } from './logo.data';

const LOGO_CID = 'multigym-hr-logo';
const logoAttachment = () => ({
  filename: 'logo.png',
  content: Buffer.from(LOGO_PNG_BASE64, 'base64'),
  contentType: 'image/png',
  cid: LOGO_CID,
  contentDisposition: 'inline' as const,
});

// Outgoing mail over the SMTP account in .env (SMTP_HOST / SMTP_PORT /
// SMTP_SECURE / SMTP_USER / SMTP_PASS). Port 587 with SMTP_SECURE=false
// upgrades via STARTTLS; port 465 uses SMTP_SECURE=true.
// Env is read lazily so ConfigModule has loaded .env before the first send.
@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private transporter: nodemailer.Transporter | null = null;

  private getTransporter() {
    if (this.transporter) return this.transporter;
    const host = process.env.SMTP_HOST;
    const user = process.env.SMTP_USER;
    const pass = process.env.SMTP_PASS;
    if (!host || !user || !pass) {
      throw new Error('SMTP is not configured (SMTP_HOST, SMTP_USER, SMTP_PASS)');
    }
    const port = Number(process.env.SMTP_PORT) || 587;
    this.transporter = nodemailer.createTransport({
      host,
      port,
      secure: String(process.env.SMTP_SECURE).toLowerCase() === 'true' || port === 465,
      auth: { user, pass },
    });
    return this.transporter;
  }

  private get from() {
    const address = process.env.SMTP_FROM || process.env.SMTP_USER;
    const name = process.env.MAIL_FROM_NAME || 'Multigym HR';
    return `"${name}" <${address}>`;
  }

  async sendEmail(to: string, subject: string, text: string, html?: string): Promise<string> {
    try {
      // Attach the logo only when the HTML points at it.
      const attachments = html?.includes(`cid:${LOGO_CID}`) ? [logoAttachment()] : undefined;
      const info = await this.getTransporter().sendMail({ from: this.from, to, subject, text, html, attachments });
      return `Email sent (${info.messageId})`;
    } catch (err) {
      this.logger.error(`Failed to send "${subject}" to ${to}: ${(err as Error).message}`);
      throw err;
    }
  }

  async sendPasswordResetCode(to: string, name: string, code: string, minutes: number) {
    const subject = 'Your password reset code';
    const text =
      `Hi ${name || 'there'},\n\n` +
      `Your password reset code is: ${code}\n\n` +
      `It expires in ${minutes} minutes. If you did not request a reset, ignore this email; your password will not change.\n`;
    const html = passwordResetHtml({ name: name || 'there', email: to, code, minutes });
    return this.sendEmail(to, subject, text, html);
  }
}

// Brand palette (matches the web app): charcoal #18181B, gold #E6BB60, red #FF1818.
// Table layout + inline styles so it renders the same in Gmail, Outlook and phone mail apps.
// The logo is attached to the email itself (cid:LOGO_CID, see logoAttachment),
// so it shows without hosting; MAIL_LOGO_URL overrides it with a public image URL.
export function passwordResetHtml({ name, email, code, minutes }: { name: string; email: string; code: string; minutes: number }) {
  const brand = escapeHtml(process.env.MAIL_FROM_NAME || 'Multigym HR');
  const logoSrc = escapeHtml(process.env.MAIL_LOGO_URL || `cid:${LOGO_CID}`);
  const year = new Date().getFullYear();
  const font = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const header = `<img src="${logoSrc}" alt="${brand}" width="84" height="80" style="display:block;width:84px;height:80px;border:0;outline:none">`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only">
<title>Your password reset code</title>
</head>
<body style="margin:0;padding:0;background:#F4F4F5;-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">Your code is ${code}. It expires in ${minutes} minutes.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F4F4F5">
  <tr><td align="center" style="padding:32px 16px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;font-family:${font}">

      <!-- Header -->
      <tr><td style="background:#18181B;border-radius:16px 16px 0 0;padding:20px 32px">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
          <td width="84">${header}</td>
          <td style="padding-left:16px">
            <div style="font-size:18px;font-weight:800;letter-spacing:0.5px;color:#FFFFFF">${brand}</div>
            <div style="margin-top:2px;font-size:11px;font-weight:600;letter-spacing:1.5px;text-transform:uppercase;color:#E6BB60">Account security</div>
          </td>
        </tr></table>
      </td></tr>
      <tr><td style="height:4px;line-height:4px;font-size:0;background:#E6BB60">&nbsp;</td></tr>

      <!-- Body -->
      <tr><td style="background:#FFFFFF;padding:36px 32px 8px">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
          <td width="48" height="48" align="center" valign="middle" style="width:48px;height:48px;border-radius:24px;background:#FBF3E0;font-size:22px;line-height:48px">&#128274;</td>
        </tr></table>
        <h1 style="margin:20px 0 8px;font-size:24px;line-height:1.3;font-weight:800;color:#18181B">Reset your password</h1>
        <p style="margin:0 0 4px;font-size:15px;line-height:1.6;color:#3F3F46">Hi ${escapeHtml(name)},</p>
        <p style="margin:0;font-size:15px;line-height:1.6;color:#3F3F46">We received a request to reset the password for <strong style="color:#18181B">${escapeHtml(email)}</strong>. Enter this code in the app or on the website to continue:</p>
      </td></tr>

      <!-- Code -->
      <tr><td style="background:#FFFFFF;padding:24px 32px">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
          <tr><td align="center" style="background:#FAFAFA;border:2px dashed #E6BB60;border-radius:14px;padding:22px 12px">
            <div style="font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#71717A;margin-bottom:10px">Your verification code</div>
            <div style="font-family:'SFMono-Regular',Consolas,'Courier New',monospace;font-size:38px;line-height:1;font-weight:800;letter-spacing:12px;color:#18181B;padding-left:12px">${code}</div>
          </td></tr>
        </table>
        <p style="margin:16px 0 0;text-align:center;font-size:13px;color:#71717A">&#9201; This code expires in <strong style="color:#18181B">${minutes} minutes</strong> and can only be used once.</p>
      </td></tr>

      <!-- Security note -->
      <tr><td style="background:#FFFFFF;padding:8px 32px 32px">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
          <tr><td style="background:#FFF5F5;border-left:4px solid #FF1818;border-radius:8px;padding:14px 16px;font-size:13px;line-height:1.6;color:#3F3F46">
            <strong style="color:#D90404">Didn't ask for this?</strong> You can safely ignore this email — your password won't change. Never share this code with anyone, including HR staff.
          </td></tr>
        </table>
      </td></tr>

      <!-- Footer -->
      <tr><td style="background:#FAFAFA;border-top:1px solid #E4E4E7;border-radius:0 0 16px 16px;padding:20px 32px;text-align:center;font-size:12px;line-height:1.6;color:#A1A1AA">
        This is an automated message from ${brand}. Please don't reply.<br>&copy; ${year} ${brand}
      </td></tr>

    </table>
  </td></tr>
</table>
</body>
</html>`;
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
}
