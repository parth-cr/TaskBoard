const request = require('supertest');
const { createApp, MAX_TITLE_LENGTH } = require('../src/app');

/** In-memory stand-in for the PostgreSQL repository. */
function createFakeRepo() {
  let tasks = [];
  let nextId = 1;
  return {
    async list() {
      return [...tasks].reverse();
    },
    async create(title) {
      const task = { id: nextId++, title, completed: false, createdAt: new Date().toISOString() };
      tasks.push(task);
      return task;
    },
    async update(id, completed) {
      const task = tasks.find((t) => t.id === id);
      if (!task) return null;
      task.completed = completed;
      return task;
    },
    async remove(id) {
      const before = tasks.length;
      tasks = tasks.filter((t) => t.id !== id);
      return tasks.length < before;
    },
  };
}

describe('TaskBoard API', () => {
  let app;
  let repo;

  beforeEach(() => {
    repo = createFakeRepo();
    app = createApp({ taskRepo: repo, checkDb: async () => {}, version: 'sha-test123' });
  });

  describe('GET /api/health', () => {
    it('returns ok when the database is reachable', async () => {
      const res = await request(app).get('/api/health');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ status: 'ok', db: 'up' });
    });

    it('returns 503 when the database is down', async () => {
      const failing = createApp({
        taskRepo: repo,
        checkDb: async () => { throw new Error('connection refused'); },
      });
      const res = await request(failing).get('/api/health');
      expect(res.status).toBe(503);
      expect(res.body.db).toBe('down');
    });
  });

  it('GET /api/version returns the running version', async () => {
    const res = await request(app).get('/api/version');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ version: 'sha-test123' });
  });

  describe('tasks CRUD', () => {
    it('creates and lists tasks (newest first)', async () => {
      await request(app).post('/api/tasks').send({ title: 'first' }).expect(201);
      const created = await request(app).post('/api/tasks').send({ title: '  second  ' });
      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({ id: 2, title: 'second', completed: false });

      const res = await request(app).get('/api/tasks');
      expect(res.status).toBe(200);
      expect(res.body.map((t) => t.title)).toEqual(['second', 'first']);
    });

    it.each([
      [{}, 'title is required'],
      [{ title: '   ' }, 'title is required'],
      [{ title: 42 }, 'title is required'],
      [{ title: 'x'.repeat(MAX_TITLE_LENGTH + 1) }, `title must be at most ${MAX_TITLE_LENGTH} characters`],
    ])('rejects invalid body %j', async (body, error) => {
      const res = await request(app).post('/api/tasks').send(body);
      expect(res.status).toBe(400);
      expect(res.body.error).toBe(error);
    });

    it('rejects malformed JSON', async () => {
      const res = await request(app)
        .post('/api/tasks')
        .set('Content-Type', 'application/json')
        .send('{"title":');
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('invalid JSON body');
    });

    it('marks a task as completed', async () => {
      await request(app).post('/api/tasks').send({ title: 'todo' });
      const res = await request(app).patch('/api/tasks/1').send({ completed: true });
      expect(res.status).toBe(200);
      expect(res.body.completed).toBe(true);
    });

    it('validates PATCH input', async () => {
      await request(app).patch('/api/tasks/abc').send({ completed: true }).expect(400);
      await request(app).patch('/api/tasks/1').send({ completed: 'yes' }).expect(400);
      await request(app).patch('/api/tasks/99').send({ completed: true }).expect(404);
    });

    it('deletes a task', async () => {
      await request(app).post('/api/tasks').send({ title: 'temp' });
      await request(app).delete('/api/tasks/1').expect(204);
      await request(app).delete('/api/tasks/1').expect(404);
      await request(app).delete('/api/tasks/0').expect(400);
    });
  });

  it('returns 500 without leaking details when the repository fails', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    repo.list = async () => { throw new Error('db exploded'); };
    const res = await request(app).get('/api/tasks');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'internal server error' });
    spy.mockRestore();
  });

  it('returns 404 for unknown API routes', async () => {
    const res = await request(app).get('/api/nope');
    expect(res.status).toBe(404);
  });
});
