'use strict'

const fp = require('fastify-plugin')
const swagger = require('@fastify/swagger')
const swaggerUi = require('@fastify/swagger-ui')
const { createJsonSchemaTransform, jsonSchemaTransformObject } = require('fastify-type-provider-zod')

async function swaggerPlugin(fastify) {
  await fastify.register(swagger, {
    transform: createJsonSchemaTransform({ skipList: ['/docs', '/docs/*'] }),
    transformObject: jsonSchemaTransformObject,
    openapi: {
      openapi: '3.0.3',
      info: {
        title: 'pERP-2027 API',
        description: 'Documentación OpenAPI de la API REST de pERP-2027 (Fastify + PostgreSQL 18)',
        version: '1.0.0',
      },
      components: {
        securitySchemes: {
          bearerAuth: {
            type: 'http',
            scheme: 'bearer',
            bearerFormat: 'JWT',
          },
        },
      },
      security: [{ bearerAuth: [] }],
    },
  })

  await fastify.register(swaggerUi, {
    routePrefix: '/docs',
    uiConfig: {
      docExpansion: 'list',
      deepLinking: false,
    },
  })
}

module.exports = fp(swaggerPlugin, { name: 'swagger' })
