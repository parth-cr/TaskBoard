import { useEffect, useState } from 'react';
import { api } from './api.js';

export default function App() {
  const [tasks, setTasks] = useState([]);
  const [title, setTitle] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState('');

  useEffect(() => {
    Promise.all([api.listTasks(), api.version()])
      .then(([taskList, v]) => {
        setTasks(taskList);
        setVersion(v.version);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  async function run(action) {
    setError('');
    try {
      await action();
    } catch (err) {
      setError(err.message);
    }
  }

  const addTask = (e) => {
    e.preventDefault();
    run(async () => {
      const task = await api.createTask(title);
      setTasks((prev) => [task, ...prev]);
      setTitle('');
    });
  };

  const toggleTask = (task) =>
    run(async () => {
      const updated = await api.setCompleted(task.id, !task.completed);
      setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    });

  const deleteTask = (id) =>
    run(async () => {
      await api.deleteTask(id);
      setTasks((prev) => prev.filter((t) => t.id !== id));
    });

  const remaining = tasks.filter((t) => !t.completed).length;

  return (
    <main className="container">
      <header>
        <h1>TaskBoard</h1>
        <p className="subtitle">React → Nginx → Node.js API → PostgreSQL, all in Docker</p>
      </header>

      <form className="add-form" onSubmit={addTask}>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="What needs to be done?"
          maxLength={200}
          aria-label="New task title"
        />
        <button type="submit" disabled={!title.trim()}>
          Add
        </button>
      </form>

      {error && <p className="error" role="alert">{error}</p>}

      {loading ? (
        <p className="muted">Loading…</p>
      ) : tasks.length === 0 ? (
        <p className="muted">No tasks yet. Add your first one above.</p>
      ) : (
        <ul className="task-list">
          {tasks.map((task) => (
            <li key={task.id} className={task.completed ? 'done' : ''}>
              <label>
                <input
                  type="checkbox"
                  checked={task.completed}
                  onChange={() => toggleTask(task)}
                />
                <span>{task.title}</span>
              </label>
              <button className="delete" onClick={() => deleteTask(task.id)} aria-label={`Delete ${task.title}`}>
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}

      <footer>
        <span>{remaining} remaining</span>
        {version && <span className="version">API version: {version}</span>}
      </footer>
    </main>
  );
}
