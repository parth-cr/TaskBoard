const express = require('express');

const MAX_TITLE_LENGTH = 200;

/**
 * Builds the Express app. Dependencies are injected so the app can be
 * tested without a real database.
 */
function createApp({ taskRepo, checkDb, version = 'dev' }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '10kb' }));

  // Async handler wrapper: forwards rejected promises to the error middleware
  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  const parseId = (raw) => {
    const id = Number(raw);
    return Number.isInteger(id) && id > 0 ? id : null;
  };

  // Liveness + readiness: also checks the DB connection
  app.get('/api/health', async (req, res) => {
    try {
      await checkDb();
      res.json({ status: 'ok', db: 'up' });
    } catch {
      res.status(503).json({ status: 'error', db: 'down' });
    }
  });

  // Shows which image tag is running: handy for verifying deployments
  app.get('/api/version', (req, res) => {
    res.json({ version });
  });

  app.get('/api/tasks', wrap(async (req, res) => {
    res.json(await taskRepo.list());
  }));

  app.post('/api/tasks', wrap(async (req, res) => {
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    if (!title) {
      return res.status(400).json({ error: 'title is required' });
    }
    if (title.length > MAX_TITLE_LENGTH) {
      return res.status(400).json({ error: `title must be at most ${MAX_TITLE_LENGTH} characters` });
    }
    const task = await taskRepo.create(title);
    res.status(201).json(task);
  }));

  app.patch('/api/tasks/:id', wrap(async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'invalid id' });
    if (typeof req.body?.completed !== 'boolean') {
      return res.status(400).json({ error: 'completed must be a boolean' });
    }
    const task = await taskRepo.update(id, req.body.completed);
    if (!task) return res.status(404).json({ error: 'task not found' });
    res.json(task);
  }));

  app.delete('/api/tasks/:id', wrap(async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'invalid id' });
    const deleted = await taskRepo.remove(id);
    if (!deleted) return res.status(404).json({ error: 'task not found' });
    res.status(204).end();
  }));

  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'not found' });
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'invalid JSON body' });
    }
    console.error(err);
    res.status(500).json({ error: 'internal server error' });
  });

  return app;
}

module.exports = { createApp, MAX_TITLE_LENGTH };
