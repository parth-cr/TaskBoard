# TaskBoard: Containerized 3-Tier App with CI/CD to AWS EC2

![CI](https://github.com/parth-cr/TaskBoard/actions/workflows/ci.yml/badge.svg)
![Docker](https://img.shields.io/badge/Docker-multi--stage-2496ED?logo=docker&logoColor=white)
![GitHub Actions](https://img.shields.io/badge/CI%2FCD-GitHub%20Actions-2088FF?logo=githubactions&logoColor=white)
![AWS](https://img.shields.io/badge/AWS-EC2-FF9900?logo=amazonaws&logoColor=white)
![Nginx](https://img.shields.io/badge/Nginx-reverse%20proxy-009639?logo=nginx&logoColor=white)

> **DevOps Roadmap: Project 1 (Beginner), Weeks 5–8.**
> A React + Node.js + PostgreSQL task app, containerized with optimized Docker images, served behind an
> Nginx reverse proxy with HTTPS, and automatically tested, built, and deployed to AWS EC2 by GitHub Actions,
> with **automatic rollback** if the new version is unhealthy.
>
> **Full walkthrough:** [End-to-End Guide](docs/END_TO_END_GUIDE.md)
> covers the whole process, from local setup to the live deployment, plus the problems hit on the way.
>
> **Next project:** [TaskBoard-Infra](https://github.com/parth-cr/TaskBoard-Infra) runs this app on load-balanced servers,
> using Terraform, Ansible and a Jenkins DevSecOps pipeline.

---

## 🏗️ Architecture

```
 Developer ──git push──▶ GitHub ──▶ GitHub Actions
                                     ├─ CI: lint → test → build images → push to Docker Hub (sha-xxxxxxx)
                                     └─ CD: scp compose files → ssh → scripts/deploy.sh <tag>
                                                                    │ pull, up -d, health check,
                                                                    ▼ rollback on failure
                    ┌──────────────────────── AWS EC2 (Ubuntu + Docker) ─────────────────────────┐
                    │                                                                             │
  User ──HTTPS──▶   │  nginx:80/443 ──/──────▶ frontend (nginx-unprivileged:8080, React build)    │
  (Let's Encrypt)   │       │                                                       [edge net]    │
                    │       └──/api/──▶ backend (Node.js:3000, non-root) ──▶ PostgreSQL (volume)  │
                    │                                                    [data net, internal]     │
                    └─────────────────────────────────────────────────────────────────────────────┘
```

| Component | Tech | Notes |
|---|---|---|
| Frontend | React 18 + Vite | Built to static files, served by **non-root** Nginx on port 8080 |
| Backend | Node.js 20 + Express | REST API, health check, graceful shutdown, runs as `node` user |
| Database | PostgreSQL 16 | Named volume, on an **internal** network (no internet, no public port) |
| Reverse proxy | Nginx 1.27 | Routes `/` and `/api`, TLS termination, security headers, gzip |
| CI | GitHub Actions | Lint, unit tests, Docker build with layer cache, push on `main` |
| CD | GitHub Actions + SSH | Deploys exact commit tag, health-gated, auto-rollback |
| Registry | Docker Hub | Immutable tags: `sha-<commit>` |

---

## ✨ DevOps Features

- **Multi-stage Dockerfiles**: build tools never reach the final image
- **Non-root containers**, pinned base image versions (no `latest`)
- **Docker health checks** + `depends_on: condition: service_healthy` start-up ordering
- **Network segmentation**: DB is only reachable from the backend
- **CI on every PR** with branch protection (merge only if green)
- **Immutable image tags** (`sha-abc1234`) so every deploy is traceable to a commit
- **Automated deploy with health-gated rollback** (`scripts/deploy.sh`)
- **One-click manual rollback** (run the CD workflow with an older tag)
- **HTTPS** via Let's Encrypt with auto-renewal cron
- **Secrets** only in GitHub Secrets and the server's `.env`, never in Git
- Log rotation and memory limits for a small (t2/t3.micro) instance
- `/api/version` endpoint shows which build is live

---

## 📁 Project Structure

```
project-1-docker-cicd/
├── backend/                  # Express API
│   ├── src/ (app.js, db.js, server.js)
│   ├── test/app.test.js      # Jest + Supertest
│   └── Dockerfile
├── frontend/                 # React (Vite)
│   ├── src/
│   ├── nginx.conf            # SPA config inside frontend container
│   └── Dockerfile
├── nginx/
│   ├── http/default.conf.template    # local dev + first deploy
│   └── https/default.conf.template   # production TLS
├── scripts/
│   ├── ec2-setup.sh          # one-time server bootstrap (Docker, firewall, swap)
│   ├── deploy.sh             # deploy + health check + rollback
│   └── init-letsencrypt.sh   # get TLS cert, switch to HTTPS, renewal cron
├── .github/workflows/
│   ├── ci.yml
│   └── cd.yml
├── docker-compose.yml        # local: builds from source
├── docker-compose.prod.yml   # EC2: pulls images from Docker Hub
└── .env.example
```

---

## 🚀 Step 1: Run Locally

**Prerequisites:** [Docker Desktop](https://www.docker.com/products/docker-desktop/) (enable the WSL2 backend on Windows), Git.

```bash
cp .env.example .env          # defaults work for local
docker compose up --build -d
docker compose ps             # all services should become "healthy"
```

Open **http://localhost**. Useful commands:

```bash
docker compose logs -f backend
curl http://localhost/api/health
docker compose exec db psql -U taskboard -c "SELECT * FROM tasks;"
docker compose down           # stop (data kept in the pgdata volume)
docker compose down -v        # stop and delete the data
```

**Without Docker (for app development):**
```bash
# terminal 1: needs a PostgreSQL; easiest: docker compose up -d db
cd backend && npm install
PGHOST=localhost PGUSER=taskboard PGPASSWORD=taskboard PGDATABASE=taskboard npm run dev
# terminal 2
cd frontend && npm install && npm run dev    # http://localhost:5173
```

**Run the checks CI runs:**
```bash
cd backend  && npm ci && npm run lint && npm test
cd frontend && npm ci && npm run lint && npm run build
```

### 📏 Measure image sizes (put the result in your resume!)

```bash
docker images | grep taskboard
```

Compared with a naive single-stage image (`FROM node:20` + `COPY . .` + `npm install`):

| Image | Naive (`node:20`) | Optimized (multi-stage, alpine) | Reduction |
|---|---|---|---|
| backend | 1.14 GB | 136 MB | **88% smaller** |
| frontend | 1.16 GB | 48.4 MB | **96% smaller** |
| **total** | 2.30 GB | 184 MB | **92% smaller** |

The frontend gains the most because the final image holds only Nginx and the built static files: no Node.js,
no `node_modules`, no source code.

---

## 🔧 Step 2: GitHub Setup

1. Create a **public GitHub repo** (this one: `parth-cr/TaskBoard`) and push this folder:
   ```bash
   git init -b main
   git add .
   git commit -m "Project 1: containerized app with CI/CD"
   git remote add origin https://github.com/parth-cr/TaskBoard.git
   git push -u origin main
   ```
2. Create a **Docker Hub access token**: Docker Hub → Account settings → Personal access tokens → *Read & Write*.
3. In the GitHub repo → **Settings → Secrets and variables → Actions**, add:

   | Type | Name | Value |
   |---|---|---|
   | Variable | `DOCKERHUB_USERNAME` | your Docker Hub username |
   | Secret | `DOCKERHUB_TOKEN` | the access token |
   | Secret | `EC2_HOST` | EC2 public IP or domain (Step 3) |
   | Secret | `EC2_USER` | `ubuntu` |
   | Secret | `EC2_SSH_KEY` | full contents of your `.pem` private key |
   | Variable | `APP_URL` | `http://<ec2-ip>` (later `https://<domain>`) |

4. **Branch protection**: Settings → Branches → Add rule for `main` → *Require a pull request* and
   *Require status checks to pass* (select the CI jobs).
5. Settings → Environments → create `production` (optionally add yourself as a required reviewer
   for a manual approval gate before each deploy).

> The images are pushed as **public** Docker Hub repos so EC2 can pull without logging in.

---

## ☁️ Step 3: AWS EC2 Setup

1. **Launch an instance**: Ubuntu 24.04, `t2.micro` / `t3.micro` (free tier), 20 GB gp3.
2. **Key pair**: create one and download the `.pem` file (this goes into `EC2_SSH_KEY`).
3. **Security Group** inbound rules:

   | Port | Source | Why |
   |---|---|---|
   | 22 | **My IP** (and see note below) | SSH |
   | 80 | 0.0.0.0/0 | HTTP + Let's Encrypt challenge |
   | 443 | 0.0.0.0/0 | HTTPS |

   > ⚠️ GitHub-hosted runners use changing IPs, so the CD pipeline needs port 22 reachable from the
   > internet. Keep it key-only (password login is disabled by default on Ubuntu AMIs) and fail2ban is
   > installed by the setup script. In Project 2 you'll replace this with SSM / a self-hosted runner.

4. **User data**: paste the contents of [`scripts/ec2-setup.sh`](scripts/ec2-setup.sh) in
   *Advanced details → User data*, or SSH in and run `sudo bash ec2-setup.sh`.
5. (Recommended) Allocate an **Elastic IP** and attach it so the IP doesn't change on reboot.
6. **Create the server `.env`**:
   ```bash
   ssh -i key.pem ubuntu@<ec2-ip>
   nano /opt/taskboard/.env      # copy from .env.example, set a strong POSTGRES_PASSWORD,
                                 # DOCKERHUB_USERNAME, DOMAIN=<ec2-ip>, NGINX_MODE=http
   chmod 600 /opt/taskboard/.env
   ```
7. **Deploy**: push a commit to `main` (or Actions → CD → *Run workflow* with tag `sha-xxxxxxx`).
   Open `http://<ec2-ip>`. The footer shows the deployed version.

---

## 🔒 Step 4: HTTPS with Let's Encrypt

1. Get a domain (or a free subdomain from [DuckDNS](https://www.duckdns.org/)) and point an **A record**
   to the EC2 IP.
2. On the server, set `DOMAIN=your.domain` and `LETSENCRYPT_EMAIL=you@...` in `/opt/taskboard/.env`, then:
   ```bash
   cd /opt/taskboard
   IMAGE_TAG=$(cat .deployed_tag) docker compose -f docker-compose.prod.yml up -d nginx   # pick up new DOMAIN
   bash scripts/init-letsencrypt.sh
   ```
3. Update the `EC2_HOST` secret and `APP_URL` variable to the domain. Visit `https://your.domain`.

The script switches `NGINX_MODE=https`, which enables the HTTP→HTTPS redirect, HSTS and security
headers, and installs a daily cron job to renew the certificate.

---

## 🔄 Deployment & Rollback

| Scenario | What happens |
|---|---|
| PR opened | CI runs lint, tests, Docker build (no push) |
| Merge to `main` | CI pushes `sha-<commit>` images → CD deploys that exact tag |
| New version unhealthy | `deploy.sh` automatically redeploys the previous tag and the CD job fails (red ❌) |
| Manual rollback | Actions → **CD** → *Run workflow* → `image_tag: sha-<older commit>` |

Check what's running: `curl https://your.domain/api/version`

**Try it:** break the health check on purpose (e.g. make `/api/health` return 500), merge, and watch
the pipeline roll back automatically. Screenshot it for your README. 📸

---

## 📸 Screenshots

_Add these to `docs/` after you deploy:_
- [ ] App running on your domain with HTTPS padlock
- [ ] GitHub Actions CI run (all jobs green)
- [ ] CD run showing the deploy log
- [ ] Automatic rollback log
- [ ] `docker images` size comparison

---

## 🧗 Challenges & Learnings

- **CI couldn't log in to Docker Hub:** the credentials were saved as Codespaces secrets, which workflows can't read.
  Moving them to Actions secrets fixed it.
- **The first deploy failed with `ssh: no key found`:** the private key hadn't been saved correctly in GitHub. The log
  showed that the server was reachable, which narrowed it down to the key.
- **The website ports timed out:** the AWS security group allowed only SSH. After adding rules for 80 and 443, the error
  changed to "connection refused", which showed the network was open and only the app was missing.

The full list is in the [End-to-End Guide](docs/END_TO_END_GUIDE.md#12-problems-we-hit-and-how-we-fixed-them).

---

## 🔮 Future Improvements (covered in later projects)

- Provision EC2/VPC with **Terraform** instead of the console: see [TaskBoard-Infra](https://github.com/parth-cr/TaskBoard-Infra)
- Image vulnerability scanning with **Trivy** and code quality with **SonarQube**: see [TaskBoard-Infra](https://github.com/parth-cr/TaskBoard-Infra)
- Replace SSH deploys with **AWS SSM** or a pull-based model (Project 3: GitOps)
- Monitoring with **Prometheus + Grafana** (Project 3)

---

## 🧹 Cleanup (avoid AWS charges)

- Terminate the EC2 instance
- **Release the Elastic IP** (unattached Elastic IPs are billed)
- Delete the key pair / security group if no longer needed

---

## 📝 Resume Bullet

> Containerized a 3-tier web application (React, Node.js, PostgreSQL) using multi-stage, non-root Docker
> images (**92% smaller**, 2.3 GB → 184 MB) and built a GitHub Actions CI/CD pipeline that tests, builds, and deploys immutable
> images to AWS EC2 behind Nginx, with health-checked deployments that complete in **about 1 minute**.

Add HTTPS and automatic rollback to this bullet once they've been enabled and tested.
