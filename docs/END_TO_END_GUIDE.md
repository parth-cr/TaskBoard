# TaskBoard: End-to-End Guide

How this project goes from source code on a laptop to a live app on AWS EC2, in the order it was done, including
what went wrong and how it was fixed.

For a short overview, see the [README](../README.md).

**Placeholders used below**

| Placeholder | Meaning |
|---|---|
| `<server-ip>` | Public IP address of the EC2 instance |
| `<dockerhub-user>` | Docker Hub username |
| `<key>.pem` | SSH private key for the EC2 instance |
| `sha-xxxxxxx` | Image tag made from the first 7 characters of a commit ID |

**Contents**

1. [Current status](#1-current-status)
2. [How it works](#2-how-it-works)
3. [Run it locally](#3-run-it-locally)
4. [Docker images](#4-docker-images)
5. [Set up GitHub and Docker Hub](#5-set-up-github-and-docker-hub)
6. [Set up the EC2 server](#6-set-up-the-ec2-server)
7. [Deploy](#7-deploy)
8. [Verify the deployment](#8-verify-the-deployment)
9. [Roll back](#9-roll-back)
10. [Add HTTPS](#10-add-https)
11. [Day-to-day operations](#11-day-to-day-operations)
12. [Problems we hit and how we fixed them](#12-problems-we-hit-and-how-we-fixed-them)
13. [Security](#13-security)
14. [Clean up AWS](#14-clean-up-aws)

---

## 1. Current status

As of 22 December 2026:

| Part | Status |
|---|---|
| App running locally in Docker | Done |
| CI: lint, test, build and push images | Done |
| EC2 server set up | Done |
| CD: deploy to EC2 | Done, first successful deploy of `sha-0a646d3` |
| Automatic rollback | Written, **not tested yet** |
| HTTPS | Written, **not enabled yet** (needs a domain) |

**Measured results**

| Measurement | Result |
|---|---|
| Backend image | 1.14 GB → 136 MB (88% smaller) |
| Frontend image | 1.16 GB → 48.4 MB (96% smaller) |
| Both images | 2.30 GB → 184 MB (92% smaller) |
| Backend unit tests | 14 passing |
| Deploy workflow (CD) | 1 min 6 s |

The larger sizes come from simple single-stage `node:20` builds, made only for comparison.

---

## 2. How it works

### From commit to production

```mermaid
flowchart TD
    A[Push to main] --> B[CI: lint and test backend]
    A --> C[CI: lint and build frontend]
    B --> D[CI: build Docker images]
    C --> D
    D --> E[Push sha-xxxxxxx images to Docker Hub]
    E --> F[CD: copy Compose, Nginx and script files to EC2]
    F --> G[deploy.sh pulls images and starts containers]
    G --> H{Healthy within 2 minutes?}
    H -->|Yes| I[Save tag as last good version]
    H -->|No| J[Redeploy last good version and fail the job]
```

A pull request runs the same tests and image builds, but doesn't push images or deploy.

### On the server

```mermaid
flowchart LR
    U[Browser] -->|port 80| N[Nginx]
    N -->|"/"| F[Frontend<br/>static React files]
    N -->|"/api"| B[Backend<br/>Node.js API]
    B --> D[(PostgreSQL)]
```

| Container | Image | Job |
|---|---|---|
| `nginx` | `nginx:1.27-alpine` | The only container open to the internet. Sends `/api` to the backend and everything else to the frontend |
| `frontend` | `<dockerhub-user>/taskboard-frontend` | Serves the built React files |
| `backend` | `<dockerhub-user>/taskboard-backend` | REST API |
| `db` | `postgres:16.4-alpine` | Stores tasks in the `pgdata` volume |

There are two Docker networks. `edge` connects Nginx, the frontend and the backend. `data` connects only the backend
and the database, so Nginx can't reach the database.

### API

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/health` | Health check, including the database connection |
| `GET` | `/api/version` | Image tag that is running |
| `GET` | `/api/tasks` | List tasks |
| `POST` | `/api/tasks` | Create a task: `{"title": "..."}` |
| `PATCH` | `/api/tasks/:id` | Update a task: `{"completed": true}` |
| `DELETE` | `/api/tasks/:id` | Delete a task |

---

## 3. Run it locally

**You need:** Git, and Docker with the Compose plugin. On Windows, this project was run with Docker Engine inside WSL2
Ubuntu.

```bash
git clone https://github.com/parth-cr/TaskBoard.git
cd TaskBoard
cp .env.example .env
docker compose up --build -d
docker compose ps
```

`db`, `backend` and `frontend` should show `healthy`, and `nginx` should show `Up`. Open <http://localhost>.

Test the API:

```bash
curl http://localhost/api/health
curl -X POST http://localhost/api/tasks -H 'Content-Type: application/json' -d '{"title":"Learn Docker"}'
curl http://localhost/api/tasks
```

Stop the app:

```bash
docker compose down
```

Your data is kept. `docker compose down -v` also deletes the database.

---

## 4. Docker images

| Technique | Why |
|---|---|
| Multi-stage builds | Build tools and dev dependencies stay out of the final image |
| Alpine base images | Much smaller than the full `node:20` image |
| Pinned version tags instead of `latest` | Builds are more predictable |
| Manifests copied before source code | Dependencies are reinstalled only when they change |
| Non-root users | Limits the damage if a container is compromised |
| Health checks | Compose and `deploy.sh` know when a container is actually ready |

See [backend/Dockerfile](../backend/Dockerfile) and [frontend/Dockerfile](../frontend/Dockerfile).

---

## 5. Set up GitHub and Docker Hub

### Create a Docker Hub token

In Docker Hub, go to **Account settings → Personal access tokens → Generate new token** and choose **Read & Write**.
Copy the token straight away, because it's shown only once.

Test it before saving it in GitHub:

```bash
docker login -u <dockerhub-user>
```

### Add the values to GitHub

In the repository, go to **Settings → Secrets and variables → Actions**. The page heading must say **Actions secrets and
variables**. Secrets saved under **Codespaces** can't be read by workflows.

| Type | Name | Value |
|---|---|---|
| Variable | `DOCKERHUB_USERNAME` | Docker Hub username, not the email address |
| Secret | `DOCKERHUB_TOKEN` | The token |
| Secret | `EC2_HOST` | `<server-ip>` |
| Secret | `EC2_USER` | `ubuntu` |
| Secret | `EC2_SSH_KEY` | Full contents of `<key>.pem`, including the `BEGIN` and `END` lines |
| Variable (optional) | `APP_URL` | Site address, shown as a link on each deployment |

The three `EC2_*` values come from the next section.

### Run CI

Push to `main`. When [ci.yml](../.github/workflows/ci.yml) is green, Docker Hub has two repositories,
`taskboard-backend` and `taskboard-frontend`, each with a `sha-xxxxxxx` tag and a `main` tag. Both must be **public**,
because the server pulls them without logging in.

---

## 6. Set up the EC2 server

### Launch the instance

Create a billing alert first, under **Billing → Budgets**.

| Setting | Value |
|---|---|
| Image | Ubuntu Server LTS, 64-bit x86 (this deployment runs 26.04) |
| Instance type | `t3.micro` |
| Key pair | New `.pem` key, stored outside the project folder |
| Inbound ports | 22, 80 and 443 from anywhere |
| Storage | 8 GB works; 20 GB leaves more room for old images |

Port 22 is open to all addresses because GitHub's runners connect from changing IPs. Login still needs the private key.

**About the IP address:** the default public IP changes when the instance is stopped and started. An **Elastic IP** stays
the same. If the address changes, update the `EC2_HOST` secret and `DOMAIN` in the server's `.env`.

### Connect

SSH rejects keys that other users can read, and keys on a Windows drive look that way from WSL. Copy the key into Linux
first:

```bash
mkdir -p ~/.ssh && chmod 700 ~/.ssh
cp /mnt/c/Users/<windows-user>/Downloads/<key>.pem ~/.ssh/
chmod 400 ~/.ssh/<key>.pem
ssh -i ~/.ssh/<key>.pem ubuntu@<server-ip>
```

### Install Docker and prepare the server

[ec2-setup.sh](../scripts/ec2-setup.sh) installs Docker and Compose, adds 1 GB of swap, turns on the firewall and
fail2ban, and creates `/opt/taskboard`. Run it from your own computer, in the project folder:

```bash
scp -i ~/.ssh/<key>.pem scripts/ec2-setup.sh ubuntu@<server-ip>:~
ssh -t -i ~/.ssh/<key>.pem ubuntu@<server-ip> "sudo bash ec2-setup.sh"
```

You can instead paste the script into **User data** when launching the instance.

Connect again, so your user can run Docker without `sudo`, and check the result:

```bash
docker ps && docker compose version && ls -ld /opt/taskboard
```

### Create the server's `.env`

Run this on the server. It generates the database password without displaying it.

```bash
cat > /opt/taskboard/.env <<EOF
DOCKERHUB_USERNAME=<dockerhub-user>
POSTGRES_DB=taskboard
POSTGRES_USER=taskboard
POSTGRES_PASSWORD=$(openssl rand -hex 24)
DOMAIN=<server-ip>
NGINX_MODE=http
EOF
chmod 600 /opt/taskboard/.env
```

Run it **only once**. PostgreSQL sets its password when the database is first created, so a new password in this file
later on would stop the backend from connecting.

---

## 7. Deploy

**Automatic:** push or merge to `main`. When CI passes, [cd.yml](../.github/workflows/cd.yml) deploys that commit's
images.

**Manual:** go to **Actions → CD → Run workflow** and enter an image tag such as `sha-0a646d3`.

The workflow copies `docker-compose.prod.yml`, `nginx/` and `scripts/` to `/opt/taskboard`, then runs
[deploy.sh](../scripts/deploy.sh), which:

1. Pulls the images for the requested tag.
2. Starts the containers.
3. Waits up to 2 minutes for the backend and frontend to be healthy and Nginx to be running.
4. Saves the tag in `.deployed_tag` if that succeeds.
5. Otherwise prints the logs, redeploys the previous good tag and marks the job as failed.

Containers are replaced in place, so expect a short interruption during a deploy.

---

## 8. Verify the deployment

```bash
curl http://<server-ip>/api/health
curl http://<server-ip>/api/version
```

Expected:

```
{"status":"ok","db":"up"}
{"version":"sha-xxxxxxx"}
```

Checked after the first deploy:

- The frontend loads.
- Creating, completing, deleting and listing tasks all work.
- Ports 3000, 5432 and 8080 can't be reached from the internet.

---

## 9. Roll back

**Manual:** run the CD workflow with an older `sha-xxxxxxx` tag.

**Automatic:** `deploy.sh` returns to the last good tag if a new version fails its health checks. The very first deploy
has nothing to return to.

A rollback changes the application images only. It doesn't undo database changes.

**Automatic rollback hasn't been tested yet.** To test it:

1. Change `/api/health` so it always returns status 500, and update its test so CI still passes.
2. Push to `main` and watch the CD log.
3. Confirm that the CD job fails and `/api/version` shows the previous tag again.
4. Revert the change and push.

---

## 10. Add HTTPS

**Not enabled yet.** You need a domain and an Elastic IP.

1. Point the domain's **A record** at the server's IP address.
2. On the server, set `DOMAIN=<your-domain>` and add `LETSENCRYPT_EMAIL=<your-email>` in `/opt/taskboard/.env`.
3. Restart Nginx with the new domain, then request the certificate:

   ```bash
   cd /opt/taskboard
   IMAGE_TAG=$(cat .deployed_tag) docker compose -f docker-compose.prod.yml up -d nginx
   bash scripts/init-letsencrypt.sh
   ```

[init-letsencrypt.sh](../scripts/init-letsencrypt.sh) gets the certificate, switches `NGINX_MODE` to `https` and adds a
daily renewal job. HTTP requests are then redirected to HTTPS.

---

## 11. Day-to-day operations

Run these on the server. Compose needs to know the image tag, so set it once per session:

```bash
cd /opt/taskboard
export IMAGE_TAG=$(cat .deployed_tag)
```

| Task | Command |
|---|---|
| Container status | `docker compose -f docker-compose.prod.yml ps` |
| Follow backend logs | `docker compose -f docker-compose.prod.yml logs -f backend` |
| Open a database prompt | `docker compose -f docker-compose.prod.yml exec db psql -U taskboard taskboard` |
| Back up the database | `docker compose -f docker-compose.prod.yml exec -T db pg_dump -U taskboard taskboard > ~/backup.sql` |
| Disk space | `df -h /` |
| Remove unused images | `docker image prune -a` |

Each deploy leaves the previous tagged images on disk, so check the space now and then. After removing old images, a
rollback still works because the images are downloaded again from Docker Hub.

There are no automatic backups. Copy backup files off the server, because they're lost if the instance is deleted.

---

## 12. Problems we hit and how we fixed them

| Symptom | Cause | Fix |
|---|---|---|
| CI: `Username and password required` | Docker Hub values were saved as **Codespaces** secrets | Saved them under **Actions** |
| CI: `unauthorized: incorrect username or password` | The Docker Hub login was wrong, including a mistyped username | Corrected the username and token |
| Ports 80 and 443 timed out | The security group allowed only SSH | Added HTTP and HTTPS inbound rules |
| SSH: `Connection closed` | Most likely the login time limit passed while waiting at the `yes/no` prompt | Connected again |
| `docker: command not found` on the server | The setup script hadn't run at launch | Copied it over and ran it by hand |
| CD: `ssh.ParsePrivateKey: ssh: no key found` | `EC2_SSH_KEY` didn't contain a valid private key | Copied the whole `.pem` file into the secret again |
| Server address stopped responding | The instance's public IP had changed | Used the new address in `EC2_HOST` and `DOMAIN` |

**Lessons**

- **A timeout and a refused connection mean different things.** A timeout usually means a firewall is blocking traffic.
  "Connection refused" means the server was reached but nothing is listening on that port.
- **Test credentials on their own first.** `docker login` checks a token in seconds, without waiting for a CI run.
- **Check the prompt before typing.** Your laptop, AWS CloudShell and the server are three different machines.
- **Read the first real error in the log.** Later errors are often just consequences.

---

## 13. Security

**In place**

- No secrets in Git: they're in GitHub Actions secrets and in the server's `.env`, which only its owner can read.
- Only ports 22, 80 and 443 are open.
- The database has no public port and sits on an internal network.
- The backend and frontend containers don't run as root.
- Host firewall and fail2ban are installed by the setup script.

**Known limits**

- Traffic isn't encrypted until HTTPS is enabled.
- The app has no login, so anyone with the address can change the tasks.
- SSH is open to all addresses so that GitHub can deploy.
- The deploy user can run Docker, which is equivalent to root access on the server.
- There's one server and no automatic backup or monitoring.

---

## 14. Clean up AWS

1. Back up the database if you want to keep it.
2. Terminate the EC2 instance.
3. Release the Elastic IP, if you created one. It's billed even when unattached.
4. Check that no storage volumes or snapshots are left.
5. Delete the security group and key pair.
6. Remove the `EC2_*` secrets from GitHub, or every push to `main` will try to deploy and fail.
