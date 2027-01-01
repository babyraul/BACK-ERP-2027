'use strict'

const { z } = require('zod')
const emailService = require('../modules/notificaciones/services/email.service')

async function emailRoutes(fastify) {
  fastify.post(
    '/send',
    {
      preHandler: [fastify.authenticate],
      schema: {
        body: z.object({
          destinatario: z.string().min(3),
          asunto: z.string().min(1),
          mensaje: z.string().min(1),
        }),
      },
    },
    async (request, reply) => {
      const result = await emailService.sendEmail(request.body)
      return reply.code(200).send(result)
    }
  )
}

module.exports = emailRoutes
