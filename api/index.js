const express = require('express');
const { Pool } = require('pg');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const cors = require('cors');
const sgMail = require('@sendgrid/mail');

const app = express();
const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-key-change-in-production';
const SENDGRID_API_KEY = process.env.SENDGRID_API_KEY;
const ADMIN_EMAIL = 't.conil@the-agency-immo.fr';

if (SENDGRID_API_KEY) {
  sgMail.setApiKey(SENDGRID_API_KEY);
}

// HTML escape function
function escapeHtml(text) {
  if (!text) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// Validation functions
function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function isValidPassword(password) {
  return password && password.length >= 8;
}

// Helper function to send admin notifications
async function sendAdminNotification(subject, html) {
  if (!SENDGRID_API_KEY) return;
  try {
    await sgMail.send({
      to: ADMIN_EMAIL,
      from: 't.conil@the-agency-immo.fr',
      subject: `🔔 ${subject}`,
      html
    });
  } catch (err) {
    console.error('Error sending admin notification:', err.message);
  }
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

// CORS - restrict to allowed origins
app.use(cors({
  origin: process.env.ALLOWED_ORIGINS?.split(',') || ['https://ambassadeur-the-agency.vercel.app'],
  credentials: true
}));

app.use(express.json({ limit: '10kb' })); // Limit payload size
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  next();
});

const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Token required' });
  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ error: 'Invalid token' });
    req.user = user;
    next();
  });
};

// Auth endpoints
app.post('/api/auth/register', async (req, res) => {
  try {
    const { email, password, name, role } = req.body;

    // Validate inputs
    if (!email || !isValidEmail(email)) {
      return res.status(400).json({ error: 'Invalid email format' });
    }
    if (!password || !isValidPassword(password)) {
      return res.status(400).json({ error: 'Password must be at least 8 characters' });
    }
    if (!name || name.length < 2) {
      return res.status(400).json({ error: 'Invalid name' });
    }

    // Only allow 'ambassadeur' role
    if (role !== 'ambassadeur') {
      return res.status(400).json({ error: 'Invalid role' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const result = await pool.query(
      'INSERT INTO users (email, password_hash, name, role) VALUES ($1, $2, $3, $4) RETURNING id, email, name, role',
      [email, hashedPassword, name, role]
    );
    const user = result.rows[0];
    const token = jwt.sign({ id: user.id, email }, JWT_SECRET, { expiresIn: '7d' });

    // Send welcome email to user
    if (SENDGRID_API_KEY) {
      await sgMail.send({
        to: email,
        from: 't.conil@the-agency-immo.fr',
        subject: 'Bienvenue sur The Agency Immo! 🏢',
        html: `
          <h2>Bienvenue ${escapeHtml(name)}!</h2>
          <p>Votre compte ambassadeur a été créé avec succès.</p>
          <p><strong>Email:</strong> ${escapeHtml(email)}</p>
          <p>Vous pouvez maintenant vous connecter à l'application.</p>
          <p>Cordialement,<br>The Agency Immo Team</p>
        `
      });

      // Send admin notification
      await sendAdminNotification('Nouvelle inscription', `
        <p><strong>${escapeHtml(name)}</strong> s'est inscrit!</p>
        <p><strong>Email:</strong> ${escapeHtml(email)}</p>
        <p><strong>Rôle:</strong> ambassadeur</p>
        <p><strong>Date:</strong> ${new Date().toLocaleString('fr-FR')}</p>
      `);
    }

    res.json({ user, token });
  } catch (err) {
    res.status(400).json({ error: 'Registration failed' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password required' });
    }
    const result = await pool.query('SELECT * FROM users WHERE email = $1', [email]);
    if (result.rows.length === 0) return res.status(401).json({ error: 'Invalid credentials' });
    const user = result.rows[0];
    const validPassword = await bcrypt.compare(password, user.password_hash);
    if (!validPassword) return res.status(401).json({ error: 'Invalid credentials' });
    const token = jwt.sign({ id: user.id, email: user.email }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ user: { id: user.id, email: user.email, name: user.name, role: user.role }, token });
  } catch (err) {
    res.status(400).json({ error: 'Login failed' });
  }
});

// Prospects
app.get('/api/prospects', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM prospects WHERE user_id = $1 ORDER BY created_at DESC', [req.user.id]);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/prospects', authenticateToken, async (req, res) => {
  try {
    const { name, email, phone, status } = req.body;
    const result = await pool.query(
      'INSERT INTO prospects (user_id, name, email, phone, status) VALUES ($1, $2, $3, $4, $5) RETURNING *',
      [req.user.id, name, email, phone, status || 'new']
    );

    // Send admin notification for new prospect
    await sendAdminNotification('Nouveau prospect', `
      <p><strong>${escapeHtml(name)}</strong> a été ajouté aux prospects!</p>
      <p><strong>Email:</strong> ${escapeHtml(email)}</p>
      <p><strong>Téléphone:</strong> ${escapeHtml(phone)}</p>
      <p><strong>Statut:</strong> ${escapeHtml(status || 'new')}</p>
    `);

    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(400).json({ error: 'Failed to create prospect' });
  }
});

// Biens
app.get('/api/biens', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM biens WHERE user_id = $1 ORDER BY created_at DESC', [req.user.id]);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/biens', authenticateToken, async (req, res) => {
  try {
    const { title, address, price, surface, rooms, image_url } = req.body;
    const result = await pool.query(
      'INSERT INTO biens (user_id, title, address, price, surface, rooms, image_url) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *',
      [req.user.id, title, address, price, surface, rooms, image_url]
    );

    // Send admin notification for new property
    await sendAdminNotification('Nouvelle propriété', `
      <p><strong>${escapeHtml(title)}</strong> a été ajoutée!</p>
      <p><strong>Adresse:</strong> ${escapeHtml(address)}</p>
      <p><strong>Prix:</strong> €${price?.toLocaleString('fr-FR') || 'N/A'}</p>
      <p><strong>Surface:</strong> ${escapeHtml(String(surface))}m² | <strong>Pièces:</strong> ${escapeHtml(String(rooms))}</p>
    `);

    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Contacts
app.get('/api/contacts', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM contacts WHERE user_id = $1 ORDER BY created_at DESC', [req.user.id]);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/contacts', authenticateToken, async (req, res) => {
  try {
    const { name, email, phone } = req.body;
    const result = await pool.query(
      'INSERT INTO contacts (user_id, name, email, phone) VALUES ($1, $2, $3, $4) RETURNING *',
      [req.user.id, name, email, phone]
    );

    // Send admin notification for new contact
    await sendAdminNotification('Nouveau contact', `
      <p><strong>${escapeHtml(name)}</strong> a été ajouté aux contacts!</p>
      <p><strong>Email:</strong> ${escapeHtml(email)}</p>
      <p><strong>Téléphone:</strong> ${escapeHtml(phone)}</p>
    `);

    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Tasks
app.get('/api/tasks', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM tasks WHERE user_id = $1 ORDER BY created_at DESC', [req.user.id]);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/tasks', authenticateToken, async (req, res) => {
  try {
    const { title, priority } = req.body;
    const result = await pool.query(
      'INSERT INTO tasks (user_id, title, priority) VALUES ($1, $2, $3) RETURNING *',
      [req.user.id, title, priority || 'Normal']
    );

    // Send admin notification for urgent tasks
    if (priority === 'Urgent') {
      await sendAdminNotification('⚠️ TÂCHE URGENTE', `
        <p><strong>${escapeHtml(title)}</strong></p>
        <p><strong>Priorité:</strong> <span style="color: red; font-weight: bold;">URGENT</span></p>
        <p><strong>Date:</strong> ${new Date().toLocaleString('fr-FR')}</p>
      `);
    }

    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Messages
app.get('/api/messages', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM messages WHERE user_id = $1 ORDER BY created_at DESC', [req.user.id]);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/messages', authenticateToken, async (req, res) => {
  try {
    const { recipient, content } = req.body;
    const result = await pool.query(
      'INSERT INTO messages (user_id, recipient, content) VALUES ($1, $2, $3) RETURNING *',
      [req.user.id, recipient, content]
    );

    // Send admin notification for new message
    await sendAdminNotification('📨 Nouveau message', `
      <p><strong>À:</strong> ${escapeHtml(recipient)}</p>
      <p><strong>Message:</strong> ${escapeHtml(content.substring(0, 100))}${content.length > 100 ? '...' : ''}</p>
      <p><strong>Date:</strong> ${new Date().toLocaleString('fr-FR')}</p>
    `);

    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/messages/:id', authenticateToken, async (req, res) => {
  try {
    await pool.query('DELETE FROM messages WHERE id=$1 AND user_id=$2', [req.params.id, req.user.id]);
    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Events & Anniversaires
app.get('/api/events', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM events WHERE user_id = $1 ORDER BY event_date DESC', [req.user.id]);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/events', authenticateToken, async (req, res) => {
  try {
    const { title, event_date, event_time, description } = req.body;
    const result = await pool.query(
      'INSERT INTO events (user_id, title, event_date, event_time, description) VALUES ($1, $2, $3, $4, $5) RETURNING *',
      [req.user.id, title, event_date, event_time, description]
    );

    await sendAdminNotification('📅 Nouvel événement', `
      <p><strong>${escapeHtml(title)}</strong></p>
      <p><strong>Date:</strong> ${escapeHtml(event_date)} à ${escapeHtml(event_time)}</p>
      <p><strong>Description:</strong> ${escapeHtml(description)}</p>
    `);

    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/events/:id', authenticateToken, async (req, res) => {
  try {
    await pool.query('DELETE FROM events WHERE id=$1 AND user_id=$2', [req.params.id, req.user.id]);
    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Anniversaires - Endpoint pour envoyer les souhaits (GET pour Vercel cron, POST pour manuel)
const checkBirthdays = async (req, res) => {
  try {
    const today = new Date();
    const month = String(today.getMonth() + 1).padStart(2, '0');
    const day = String(today.getDate()).padStart(2, '0');
    const todayDate = `${month}-${day}`;

    const result = await pool.query(
      "SELECT id, email, name FROM users WHERE TO_CHAR(birthdate, 'MM-DD') = $1",
      [todayDate]
    );

    for (const user of result.rows) {
      if (SENDGRID_API_KEY) {
        await sgMail.send({
          to: user.email,
          from: 't.conil@the-agency-immo.fr',
          subject: '🎂 Bon anniversaire!',
          html: `
            <h2>Joyeux Anniversaire ${user.name}! 🎉</h2>
            <p>Toute l'équipe de The Agency Immo te souhaite une excellente journée!</p>
            <p>Merci de faire partie de notre belle communauté immobilière.</p>
            <p>Cordialement,<br>The Agency Immo Team</p>
          `
        });

        // Notify admin
        await sendAdminNotification('🎂 Anniversaire', `
          <p><strong>${escapeHtml(user.name)}</strong> fête son anniversaire aujourd'hui!</p>
          <p><strong>Email:</strong> ${escapeHtml(user.email)}</p>
        `);
      }
    }

    res.json({ success: true, birthdays_found: result.rows.length });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
};

app.get('/api/birthdays/check', checkBirthdays);
app.post('/api/birthdays/check', checkBirthdays);

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

module.exports = app;
