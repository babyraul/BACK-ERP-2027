'use strict'

const nodemailer = require('nodemailer')

let cachedTransporter = null

function getTransporter() {
  if (!cachedTransporter) {
    cachedTransporter = nodemailer.createTransport({
      host: process.env.EMAIL_HOST || 'smtp.gmail.com',
      port: Number(process.env.EMAIL_PORT || 587),
      secure: Number(process.env.EMAIL_PORT || 587) === 465,
      auth: {
        user: process.env.EMAIL_USER,
        pass: process.env.EMAIL_PASS,
      },
    })
  }
  return cachedTransporter
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

async function sendEmail({ destinatario, asunto, mensaje } = {}) {
  if (!destinatario || !asunto || !mensaje) {
    const err = new Error('Faltan campos requeridos: destinatario, asunto, mensaje.')
    err.statusCode = 400
    throw err
  }

  const transporter = getTransporter()
  const safeAsunto = escapeHtml(asunto)
  const safeMensaje = escapeHtml(mensaje).replace(/\n/g, '<br/>')

  const info = await transporter.sendMail({
    from: process.env.EMAIL_FROM || `"Sistema Market" <${process.env.EMAIL_USER}>`,
    to: destinatario,
    subject: asunto,
    text: mensaje,
    html: `<div style="font-family:Inter,sans-serif;padding:24px;">
             <h2 style="color:#1e293b;">${safeAsunto}</h2>
             <p style="color:#475569;">${safeMensaje}</p>
             <hr style="margin-top:32px;border-color:#e2e8f0;"/>
             <p style="color:#94a3b8;font-size:12px;">Enviado desde Sistema Market — MiFacturaPeru</p>
           </div>`,
  })

  return { message: 'Correo enviado correctamente.', messageId: info.messageId }
}

module.exports = {
  sendEmail,
}
