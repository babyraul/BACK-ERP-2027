'use strict'

const reportesService = require('./services/reportes.service')

async function reportesRoutes(fastify) {
  fastify.addHook('preHandler', fastify.authenticate)

  fastify.get('/dashboard', async (request, reply) => {
    const data = await reportesService.getDashboardResumen(request.user)
    return reply.code(200).send(data)
  })

  fastify.get('/ventas', async (request, reply) => {
    const { desde, hasta } = request.query || {}
    const data = await reportesService.getReporteVentas(request.user, { desde, hasta })
    return reply.code(200).send(data)
  })

  fastify.get('/inventario', async (request, reply) => {
    const data = await reportesService.getReporteInventario(request.user)
    return reply.code(200).send(data)
  })

  fastify.get('/clientes', async (request, reply) => {
    const data = await reportesService.getReporteClientes(request.user)
    return reply.code(200).send(data)
  })
}

module.exports = reportesRoutes
