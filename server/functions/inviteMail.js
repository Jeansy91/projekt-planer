const escapeHtml = (s) => s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');

export const inviteHtml = (origin, registrationUrl, projectName) => `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:40px 20px;">
    <tr>
      <td align="center">
        <table width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,0.08);">
          <tr>
            <td style="background:#0f172a;padding:32px 32px 28px;text-align:center;">
              <img src="${escapeHtml(origin)}/favicon.png" width="48" height="48" alt="Projekt-Planer" style="border-radius:12px;margin-bottom:16px;display:block;margin-left:auto;margin-right:auto;" />
              <h1 style="margin:0;color:#ffffff;font-size:20px;font-weight:700;letter-spacing:-0.3px;">Projekt-Planer</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:32px;">
              <h2 style="margin:0 0 8px;color:#1e293b;font-size:18px;font-weight:700;">Projekteinladung</h2>
              <p style="margin:0 0 24px;color:#64748b;font-size:14px;line-height:1.6;">
                Du wurdest zum Projekt ${projectName ? `&bdquo;<strong style="color:#1e293b;">${escapeHtml(projectName)}</strong>&ldquo; ` : ''}im Projekt-Planer eingeladen. Registriere dich, um Zugriff zu erhalten.
              </p>
              <table width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td align="center">
                    <a href="${escapeHtml(registrationUrl)}" style="display:inline-block;background:#3b82f6;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none;padding:12px 32px;border-radius:10px;box-shadow:0 1px 2px rgba(59,130,246,0.3);">
                      Jetzt registrieren
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:24px 0 0;color:#94a3b8;font-size:12px;line-height:1.5;text-align:center;">
                Nach der Registrierung erh&auml;ltst du automatisch Zugriff auf das geteilte Projekt.
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:0 32px 24px;text-align:center;">
              <div style="border-top:1px solid #e2e8f0;padding-top:20px;">
                <p style="margin:0;color:#cbd5e1;font-size:11px;font-weight:600;letter-spacing:0.5px;text-transform:uppercase;">Projekt-Planer</p>
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
