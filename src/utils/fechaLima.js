'use strict'

function getFechaLima(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(date)
}

module.exports = { getFechaLima }
