'use strict'

const emailService = require('../modules/notificaciones/services/email.service')

async function emailRoutes(fastify) {
  fastify.post(
    '/send',
    {
      preHandler: [fastify.authenticate],
      schema: {
        body: {
          type: 'object',
          required: ['destinatario', 'asunto', 'mensaje'],
          properties: {
            destinatario: { type: 'string', minLength: 3 },
            asunto: { type: 'string', minLength: 1 },
            mensaje: { type: 'string', minLength: 1 },
          },
        },
      },
    },
    async (request, reply) => {
      const result = await emailService.sendEmail(request.body)
      return reply.code(200).send(result)
    }
  )
}

module.exports = emailRoutes
