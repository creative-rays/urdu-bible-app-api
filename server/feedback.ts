import type express from 'express'
import type Database from 'better-sqlite3'

export function registerFeedback(app: express.Express, database: Database.Database) {
  const columns = new Set((database.prepare('PRAGMA table_info(feedback)').all() as Array<{ name: string }>).map((row) => row.name))
  for (const name of ['name', 'email', 'phone']) {
    if (!columns.has(name)) database.exec(`ALTER TABLE feedback ADD COLUMN ${name} TEXT`)
  }
  app.post('/api/feedback', (request, response) => {
    const { targetType, targetReference, name, email, phone = '', message } = request.body || {}
    if (![targetType, targetReference, name, email, phone, message].every((value) => typeof value === 'string') ||
      !['commentary', 'historical-background', 'text-analysis', 'cross-references'].includes(targetType) ||
      !name.trim() || name.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 ||
      phone.length > 40 || !message.trim() || message.length > 5000 || targetReference.length > 200) {
      return response.status(400).json({ error: 'نام، درست ای میل اور رائے درج کریں۔' })
    }
    const result = database.prepare('INSERT INTO feedback (target_type, target_reference, name, email, phone, message) VALUES (?, ?, ?, ?, ?, ?)')
      .run(targetType, targetReference, name.trim(), email.trim(), phone.trim() || null, message.trim())
    // Email delivery will be configured separately when destination and credentials are supplied.
    return response.status(201).json({ id: Number(result.lastInsertRowid), stored: true })
  })
}
