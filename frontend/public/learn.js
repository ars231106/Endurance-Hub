const PARTS = [
{
  n:1, title:"What your app actually is", sub:"client · server · database · HTTP",
  body:`
<p>Three separate programs talking over a network.</p>
<ul>
<li><b>Client</b> — the browser. Downloads a page and its scripts, shows them, sends messages when you click.</li>
<li><b>Server</b> — your Python program on Render. Waits, does work, replies, waits again.</li>
<li><b>Database</b> — PostgreSQL, hosted by Neon. A different program, at a different company, whose only job is storing data on disk so it survives restarts.</li>
</ul>
<p>There is an optional fourth: <b>Redis</b>, a small fast memory next to the server. The app works without it, which is a lesson of its own (part 16).</p>
<div class="note">You proved the database is separate by accident: accounts made on <code>localhost</code> didn't work on the live site. Same code, two different databases. If the server <i>were</i> the storage, that couldn't happen.</div>
<h3>What a message looks like</h3>
<pre><code>POST /activities HTTP/1.1
Host: endurancehub-dyq3.onrender.com
Authorization: Bearer eyJhbGciOiJIUzI1NiIs...
Content-Type: application/json

{"activity_type":"run","distance_km":5,"duration_min":30,"rpe":6}</code></pre>
<table><tr><th>Part</th><th>Meaning</th></tr>
<tr><td>Method</td><td>the kind of action — GET fetch, POST create, PUT update, DELETE remove</td></tr>
<tr><td>Path</td><td>which action</td></tr>
<tr><td>Headers</td><td>metadata, including who you are</td></tr>
<tr><td>Body</td><td>the data, as JSON</td></tr></table>
<h3>Status codes in your app</h3>
<table><tr><th>Code</th><th>Where yours uses it</th></tr>
<tr><td>200</td><td>login, /me, updates</td></tr>
<tr><td>201</td><td>register, create activity</td></tr>
<tr><td>202</td><td>accepted, work still going on — file import, forgot password</td></tr>
<tr><td>204</td><td>delete activity — success, empty body</td></tr>
<tr><td>400</td><td>wrong or expired email code, used reset link</td></tr>
<tr><td>401</td><td>bad password, bad token</td></tr>
<tr><td>403</td><td>correct password, email not verified</td></tr>
<tr><td>404</td><td>missing activity, or someone else's</td></tr>
<tr><td>409</td><td>email already registered</td></tr>
<tr><td>412</td><td>the session was edited on another device since you loaded it</td></tr>
<tr><td>413</td><td>upload too large</td></tr>
<tr><td>422</td><td>malformed data — Pydantic rejected it</td></tr>
<tr><td>429</td><td>too many attempts: login, register, codes, resets, writes, imports</td></tr>
<tr><td>500</td><td>unhandled crash</td></tr>
<tr><td>503</td><td>every database connection stayed busy for 10 seconds</td></tr></table>
<p>The first digit is the summary: 2 worked, 4 is the caller's problem, 5 is ours.</p>
<h3>The idea everything rests on</h3>
<p>Between requests the server remembers <b>nothing</b> about you. Each request arrives cold. That's <b>stateless</b>, and it's the entire reason the <code>Authorization</code> header exists — the server can't remember you logged in a minute ago, so every request must carry proof.</p>
<p>It also means any copy of the server can answer any request. Production runs two worker processes, and it never matters which one you reach.</p>`,
  qs:[
   ["Why did your localhost accounts not work on the live site?","Two separate databases. The PostgreSQL on your laptop and the one at Neon hold different data. Same code, different storage."],
   ["What does stateless mean and why does it matter?","The server keeps no memory of you between requests, so every request must carry a token proving who you are. In return, any worker can answer any request."],
   ["You delete activity 14 — what does the browser send?","<code>DELETE /activities/14</code> with the token in the Authorization header. No body: the path says what, the header says who."],
   ["Why 403 rather than 401 for an unverified email?","401 means 'I don't know who you are'. 403 means 'I know you, but you can't do this yet'. The frontend uses that difference to show the code screen."]
  ]
},
{
  n:2, title:"How Python becomes a web server", sub:"main.py · uvicorn · middleware · routers",
  body:`
<h3>uvicorn — the doorman</h3>
<pre><code>uvicorn app.main:app --reload</code></pre>
<p>Go into <code>app/main.py</code>, find the object called <code>app</code>, serve it. uvicorn holds the network port open, turns raw HTTP text into Python objects, and hands them to FastAPI. It knows nothing about activities. <code>--reload</code> restarts on save, for development only. In production <b>gunicorn</b> starts two uvicorn workers and replaces any that dies.</p>

<div class="file">backend/app/main.py — the first lines</div>
<pre><code>from app.env_loader import load_env

# Load backend/.env BEFORE anything else imports app.config, which reads
# the environment at import time.
load_env()
...
import logging  # noqa: E402</code></pre>
<p><code>app/config.py</code> reads every setting at <i>import</i> time — the moment Python loads the file, not when a function runs. Load <code>.env</code> after that and the app has already picked the wrong database. That's why the imports below carry <code>noqa: E402</code>: the "imports at top" rule is broken deliberately.</p>
<div class="note">Several model imports in this file look unused and are marked <code>noqa: F401</code>. Importing a file is what <b>runs</b> the class definitions, which is what registers the tables. Alembic and <code>/ready</code> both rely on that register being complete.</div>

<h3>Starting up</h3>
<div class="file">backend/app/main.py — lifespan</div>
<pre><code>@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup work lives here rather than at import time, so importing the
    # module (for tests, for tooling) has no side effects.
    sentry_on = init_sentry()
    log.info(
        "starting",
        extra={
            "environment": settings.environment,
            "version": settings.version,
            "redis": cache.available(),
            "sentry": sentry_on,
        },
    )
    _prepare_database()
    yield
    log.info("shutting down")</code></pre>
<p>Everything before <code>yield</code> runs once at boot, everything after it at shutdown. <code>_prepare_database()</code> applies any new migration (part 14), then clears out accounts past their grace period, dead reset links and expired tokens. Housekeeping failures are logged and never stop the app starting.</p>

<h3>The app object</h3>
<div class="file">backend/app/main.py — two decisions</div>
<pre><code>docs_url=None if settings.is_production else "/docs",
...
openapi_url=None if settings.is_production else "/openapi.json",
...
allow_origins=settings.cors_origins,</code></pre>
<p>On your laptop, open <b>/docs</b>: FastAPI generated that page from your type hints alone. In production it's switched off, because a public list of every endpoint only helps an attacker.</p>
<p><code>cors_origins</code> is empty by default. <b>CORS</b> decides which <i>other</i> websites may call this API from a browser. The page and the API share one address, so the right answer is none.</p>

<h3>Middleware — layers around every request</h3>
<div class="file">backend/app/main.py</div>
<pre><code>app.add_middleware(GZipMiddleware, minimum_size=1024)
app.add_middleware(RequestSizeLimitMiddleware)
app.add_middleware(SecurityHeadersMiddleware)
app.add_middleware(RequestContextMiddleware)</code></pre>
<p>The last one added is the outermost, so a request meets them from the bottom up:</p>
<table><tr><th>Layer</th><th>Job</th></tr>
<tr><td>RequestContext</td><td>gives the request an id, times it, logs it</td></tr>
<tr><td>SecurityHeaders</td><td>tells the browser what to refuse: foreign scripts, being framed, leaking the address</td></tr>
<tr><td>RequestSizeLimit</td><td>stops bodies over 1 MB, or 10 MB for workout files</td></tr>
<tr><td>GZip</td><td>compresses replies over 1 KB</td></tr>
<tr><td>CORS</td><td>handles other origins, of which there are none</td></tr></table>

<h3>When something goes wrong</h3>
<p>Services raise plain Python errors such as <code>ActivityNotFound</code>. One table in <code>main.py</code> turns them into HTTP:</p>
<div class="file">backend/app/main.py</div>
<pre><code>_SERVICE_ERRORS = {
    ActivityNotFound: (404, "Activity not found"),
    StaleActivity: (412, "This activity was modified elsewhere. Reload and try again."),
    InvalidActivity: (422, None),
    IllegalTransition: (400, None),
    ImportNotFound: (404, "Import not found"),
}</code></pre>
<p>Anything unexpected reaches a last handler. It logs the full traceback and sends the user a deliberately vague message plus a <b>request id</b>. Stack traces reveal file paths and library versions, so they never leave the server; the id is how you find the right one in the logs.</p>

<h3>The request lifecycle</h3>
<pre><code>browser
 → uvicorn                (text → Python objects)
   → middleware           (id, headers, size, compression)
     → route matching     (which function?)
       → dependencies     (db_slot → get_db → get_current_user)
         → your endpoint
       ← return value
     ← response_model filters it
   ← JSON encoding
 ← HTTP response</code></pre>

<h3>How routing actually works</h3>
<p>At startup FastAPI reads every decorator and builds a list. A message arrives, it finds the first row where <b>both</b> method and path match. Same path with a different verb is a different function.</p>
<div class="file">backend/app/main.py</div>
<pre><code>for _router in (auth_router, activities_router, imports_router, analytics_router):
    app.include_router(_router, prefix="/v1")
    app.include_router(_router, include_in_schema=False)</code></pre>
<p>Every router is mounted twice: under <code>/v1</code> and at the root. New clients should use <code>/v1</code>, so a future <code>/v2</code> can change shape without breaking them. That loop adds all 32 endpoints, because <code>main.py</code> composes rather than builds.</p>

<h3>The four places data comes from</h3>
<p>You never call your endpoints — FastAPI does, so it must fill in the arguments. It decides from the type hints.</p>
<pre><code>def get_activity(activity_id: int,                        # 1 PATH
                 uow: UnitOfWork = Depends(get_uow)):     # 4 DEPENDENCY

def list_activities(limit: int = 50, offset: int = 0):    # 2 QUERY
def create_activity(payload: ActivityCreate):             # 3 BODY</code></pre>
<table><tr><th>#</th><th>Source</th><th>Rule FastAPI applies</th></tr>
<tr><td>1</td><td>path</td><td>name appears in {braces} in the route</td></tr>
<tr><td>2</td><td>query string</td><td>simple type with a default</td></tr>
<tr><td>3</td><td>body</td><td>the type is a Pydantic model</td></tr>
<tr><td>4</td><td>dependency</td><td>default is <code>Depends(...)</code></td></tr></table>

<h3>Health and readiness</h3>
<p><code>/health</code> asks "is the process alive?" and touches nothing else. <code>/ready</code> asks "can it do its job?" and reads every column of every table. The split matters: if the health check used the database, a short database outage would make Render restart a perfectly good app, over and over.</p>`,
  qs:[
   ["Why is load_env() called before the other imports?","app/config.py reads the environment at import time. Load .env afterwards and the app has already chosen the wrong database."],
   ["Why does main.py import models it never uses?","Importing runs the class definitions, which registers the tables on Base. Alembic's comparison and the /ready check both walk that register."],
   ["Why is /docs missing on the live site?","It lists every endpoint and schema. Handy while developing, free reconnaissance for an attacker in production."],
   ["Why must /health not check the database?","A failed health check restarts the app. Restarting doesn't fix a database outage, it turns a short one into a restart loop. /ready is the one that checks."],
   ["Why is it Depends(get_db) and not Depends(get_db())?","No brackets means you point at the function so FastAPI can call it at the right moment. With brackets Python calls it once, at import time."],
   ["Second page of 20 activities — what URL?","<code>GET /activities?limit=20&offset=20</code>"]
  ]
},
{
  n:3, title:"Talking to the database", sub:"database.py — engine · session · get_db · waiting in line",
  body:`
<p>PostgreSQL is a separate program on another machine. You must connect first, and connecting takes several round trips. Doing that per request would crawl, so connections are kept open and shared.</p>

<h3>The address</h3>
<div class="file">backend/app/config.py</div>
<pre><code>def _env(name: str, default: str = "") -&gt; str:
    return os.getenv(name, default).strip()</code></pre>
<p>Look for a setting by name; if it's missing, use the default. That's why identical code runs on your laptop and on Render: Render sets <code>DATABASE_URL</code> to the Neon database, your laptop uses its own. In production the app <b>refuses to start</b> if that address still points at localhost, or if the secret key is the development one.</p>
<div class="note"><b>localhost means "the computer I'm running on."</b> Inside Render's container that's the container itself, which has no PostgreSQL.</div>
<div class="file">backend/app/config.py — fixing the address up</div>
<pre><code>if url.startswith("postgres://"):
    url = url.replace("postgres://", "postgresql://", 1)
if url.startswith("postgresql://"):
    url = url.replace("postgresql://", "postgresql+psycopg2://", 1)
return url</code></pre>
<p>Two repairs. Some hosts hand out <code>postgres://</code>, which SQLAlchemy no longer accepts. And SQLAlchemy 2.1 changed which driver a plain <code>postgresql://</code> means, to one this app doesn't install. Naming the driver means an upgrade can't change it again.</p>

<h3>The engine</h3>
<div class="file">backend/app/databases/database.py</div>
<pre><code>        "pool_pre_ping": True,
        "pool_recycle": 300,
        "pool_size": settings.db_pool_size,
        "max_overflow": settings.db_max_overflow,
        "pool_timeout": 10,
        "connect_args": _connect_args(DATABASE_URL),
...
engine = create_engine(DATABASE_URL, **engine_kwargs)

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)</code></pre>
<p>Your phone line to PostgreSQL, created <b>once</b>. It keeps a <b>pool</b> of connections and lends them out.</p>
<table><tr><th>Setting</th><th>Why</th></tr>
<tr><td>pool_pre_ping</td><td>test a connection before lending it. Neon goes to sleep when idle and drops them; without this the first visitor after a quiet spell gets an error</td></tr>
<tr><td>pool_size + max_overflow</td><td>in production 3 + 2 per worker, two workers, so at most 10 connections</td></tr>
<tr><td>pool_timeout</td><td>give up after 10 seconds rather than hang</td></tr></table>

<h3>The session</h3>
<p>A session is a workspace for one request — a shopping cart. <code>SessionLocal</code> isn't a cart, it's what <i>makes</i> carts. <code>autocommit=False</code> means never check out on its own.</p>

<div class="file">backend/app/databases/database.py — get_db, the librarian</div>
<pre><code>def get_db(_slot: None = Depends(db_slot)):
    # FastAPI dependency: opens a session, hands it to the endpoint,
    # and guarantees it is closed afterwards - even if the request fails.
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()</code></pre>
<p>Fetches the book, hands it over, <b>waits at the desk</b>, puts it away when you return.</p>
<table><tr><th>Keyword</th><th>What happens</th></tr>
<tr><td><code>yield</code></td><td>hand it out and pause; resume when the request ends</td></tr>
<tr><td><code>return</code></td><td>function ends now, so <code>finally</code> closes the session before you can use it</td></tr></table>
<p><code>finally</code> runs even when the endpoint crashes. Without it every crash leaks a connection, until none are left and the app freezes.</p>

<h3>Waiting in line, in the right place</h3>
<p>That <code>_slot</code> argument looks unused. It fixes the worst bug the load test found.</p>
<p>A request needs two scarce things: a <b>worker thread</b> to run on and a <b>database connection</b>. With 20 people at once, some requests held a connection and waited for a thread, while others held a thread and waited for a connection. Each had what the other needed, so everybody stood still until a timeout. That's a <b>deadlock</b>.</p>
<div class="file">backend/app/databases/database.py — db_slot</div>
<pre><code>_db_slots = anyio.Semaphore(settings.db_pool_size + settings.db_max_overflow)
DB_WAIT_SECONDS = 10


async def db_slot():
    try:
        with anyio.fail_after(DB_WAIT_SECONDS):
            await _db_slots.acquire()
    except TimeoutError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="The server is busy. Please try again in a moment.",
            headers={"Retry-After": "5"},
        ) from None
    try:
        yield
    finally:
        _db_slots.release()</code></pre>
<p>A <b>semaphore</b> is a bowl of tickets, one per connection. No ticket, no thread: requests queue on the event loop, where waiting costs nothing. After 10 seconds you get a 503 with <code>Retry-After</code>, an honest "busy" instead of a hang.</p>
<div class="note">On the same PC, the slowest 5% of dashboard loads at 20 users went from 13.0 seconds to 3.2 seconds with this one change.</div>

<h3>Why one cart per request</h3>
<p>Shared cart: you add your activity, someone else adds theirs, you check out — and save their half-finished data too. Your rollback would undo their work as well.</p>
<div class="note"><b>commit</b> writes to PostgreSQL. <b>close</b> only returns the connection. Crash before commit and nothing is saved — everything between opening and commit lands together or not at all. That's a <b>transaction</b>.</div>`,
  qs:[
   ["What breaks if yield becomes return?","The function ends immediately, so finally closes the session. Your endpoint receives a closed session."],
   ["How many engines and how many sessions?","One engine per worker process (a shared pool of connections). One session per request (a private workspace, discarded afterwards)."],
   ["Does db.close() save your changes?","No. db.commit() saves; close only returns the connection. Crash before commit and nothing is written."],
   ["What was the deadlock?","Some requests held a connection and needed a thread; others held a thread and needed a connection. Queueing for a connection ticket before taking a thread means nobody holds one while waiting for the other."],
   ["Why name the driver in the database URL?","A SQLAlchemy upgrade changed the default driver to one that isn't installed. Naming it means the default no longer matters."]
  ]
},
{
  n:4, title:"Models", sub:"base.py · user.py · activity.py · otp.py",
  body:`
<p>PostgreSQL stores tables. Python thinks in objects. A model is a Python class describing one table. There are six: users, activities, email codes, password resets, revoked tokens and import jobs.</p>

<div class="file">backend/app/models/base.py</div>
<pre><code>Base = declarative_base()</code></pre>
<p>One line, easy to skip. <code>Base</code> is a <b>register of tables</b>, empty at first. Any class inheriting from it is added automatically — that's all "inherit" means here. The tests create their tables from it, and Alembic compares it with the real database.</p>

<div class="file">backend/app/models/user.py</div>
<pre><code>class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    email = Column(String, unique=True, nullable=False)
    password_hash = Column(String, nullable=False)
    is_verified = Column(Boolean, nullable=False, default=False)
    delete_requested_at = Column(DateTime(timezone=True), nullable=True, index=True)

    sessions_valid_from = Column(DateTime(timezone=True), nullable=True)

    birth_year = Column(Integer, nullable=True)   # max HR is estimated from age
    resting_hr = Column(Integer, nullable=True)   # enables the Karvonen method
    max_hr = Column(Integer, nullable=True)       # overrides the age estimate</code></pre>

<table><tr><th>Keyword</th><th>Meaning</th></tr>
<tr><td>primary_key=True</td><td>identifies the row; PostgreSQL assigns 1, 2, 3…</td></tr>
<tr><td>nullable=False</td><td>can never be empty</td></tr>
<tr><td>unique=True</td><td>no two rows may share this value</td></tr>
<tr><td>index=True</td><td>fast lookup, like a book's index</td></tr>
<tr><td>default=False</td><td>used when nobody supplies a value</td></tr>
<tr><td>timezone=True</td><td>a moment in time, not just a clock reading</td></tr></table>
<p><code>sessions_valid_from</code> is one date that can end every login at once. Part 7 uses it.</p>
<div class="note">These rules are enforced by <b>PostgreSQL itself</b>. Even a buggy app — or two requests arriving in the same millisecond — cannot create two accounts with the same email. The 409 check in the code exists to give a friendly error, not to be the real guard.</div>
<div class="file">backend/app/models/user.py — one more guard</div>
<pre><code>Index("uq_users_email_lower", func.lower(email), unique=True),</code></pre>
<p>Unique on the <b>lower-case</b> email, so <code>Sam@x.com</code> and <code>sam@x.com</code> can't become two accounts.</p>

<div class="file">backend/app/models/activity.py</div>
<pre><code>class Activity(Base):
    __tablename__ = "activities"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(
        Integer,
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    activity_type = Column(String, nullable=False)
    distance_km = Column(Float, nullable=True)
    duration_min = Column(Float, nullable=False)
    rpe = Column(Integer, nullable=False)
    avg_hr = Column(Integer, nullable=True)
    date = Column(Date, nullable=False, default=date_type.today, index=True)
    notes = Column(String, nullable=True)
    source = Column(String, nullable=True)
    external_id = Column(String, nullable=True)</code></pre>
<p><b>ForeignKey("users.id")</b> means this number must be a real id from the users table. The database refuses an activity pointing at a user who doesn't exist. <code>ondelete="CASCADE"</code> means deleting the user deletes their activities too.</p>
<p><code>source</code> and <code>external_id</code> say where an imported session came from. Both are empty for one typed by hand.</p>

<div class="file">backend/app/models/activity.py — rules on the whole table</div>
<pre><code>__table_args__ = (
    CheckConstraint("rpe &gt;= 1 AND rpe &lt;= 10", name="ck_activities_rpe_range"),
    CheckConstraint("duration_min &gt; 0", name="ck_activities_duration_positive"),
    CheckConstraint(
        "distance_km IS NULL OR distance_km &gt;= 0",
        name="ck_activities_distance_non_negative",
    ),
    Index("ix_activities_user_date", "user_id", "date"),
    Index(
        "uq_activities_user_source_external",
        "user_id", "source", "external_id",
        unique=True,
    ),
)</code></pre>
<ul>
<li><b>CheckConstraint</b> repeats what the API already checks. The API protects the front door; this protects the data from scripts, migrations and mistakes.</li>
<li><b>The (user_id, date) index</b> serves the most common question, "this person's sessions, by date", in one step.</li>
<li><b>The unique index</b> makes importing the same workout twice impossible.</li>
</ul>

<div class="file">backend/app/models/otp.py</div>
<pre><code>class EmailOTP(Base):
    __tablename__ = "email_otps"

    id = Column(Integer, primary_key=True, index=True)
    email = Column(String, nullable=False, index=True)
    code = Column(String, nullable=False)
    expires_at = Column(DateTime(timezone=True), nullable=False, index=True)
    attempts = Column(Integer, nullable=False, default=0)
    created_at = Column(DateTime(timezone=True), nullable=False, default=utcnow)</code></pre>
<p><code>attempts</code> powers the 5-guess lockout. <code>created_at</code> powers the 60-second resend cooldown. The code is stored as plain digits, a known shortcut: it lives 10 minutes and dies after five guesses. Reset links are far more powerful, so those are stored hashed (part 19).</p>

<h3>Time, in one place</h3>
<div class="file">backend/app/clock.py</div>
<pre><code>def utcnow() -&gt; datetime:
    """The current moment, timezone-aware, in UTC."""
    return datetime.now(timezone.utc)</code></pre>
<p>Python's own <code>datetime.utcnow()</code> returns a time with no time zone attached. Compare that with one that has a zone and Python raises an error. So the whole app asks this function instead.</p>

<h3>Class vs row</h3>
<pre><code>User                                  # the class  = the table
User(name="Aryan", email="a@b.com")   # an instance = one row</code></pre>

<h3>Add, flush, commit, refresh</h3>
<table><tr><th>Call</th><th>What it does</th></tr>
<tr><td>db.add(x)</td><td>into the cart</td></tr>
<tr><td>db.flush()</td><td>send it to PostgreSQL, which assigns the id, but don't finish the transaction</td></tr>
<tr><td>db.commit()</td><td>make it permanent</td></tr>
<tr><td>db.refresh(x)</td><td>read back what PostgreSQL filled in</td></tr></table>`,
  qs:[
   ["Which direction does db.refresh() move data?","From PostgreSQL into your Python object. commit() goes the other way."],
   ["Why is unique=True better than checking in Python?","The database enforces it. Even with a bug, or two simultaneous requests, a duplicate is impossible."],
   ["Why is distance_km nullable but duration_min not?","Every activity has a duration, but only distance sports have a distance. A gym session genuinely has none."],
   ["The API already rejects RPE 11. Why does the table reject it too?","The API only guards requests. A constraint also stops a script, a migration or a future service from writing bad data."],
   ["What does flush do that commit doesn't?","It sends the row so PostgreSQL assigns an id, while the transaction stays open and can still be undone."]
  ]
},
{
  n:5, title:"Schemas and sports", sub:"user_schemas.py · activity_schemas.py · domain/sports.py",
  body:`
<p>Your API is public. Anyone can send anything. Schemas check every message <b>before</b> your code sees it.</p>

<h3>Model vs schema</h3>
<table><tr><th></th><th>Model</th><th>Schema</th></tr>
<tr><td>Inherits</td><td>Base</td><td>BaseModel</td></tr>
<tr><td>Describes</td><td>a table</td><td>a message</td></tr>
<tr><td>Lives</td><td>on disk</td><td>milliseconds, in memory</td></tr></table>
<pre><code>class User(Base):              password_hash = Column(String)   # MODEL
class UserCreate(RequestModel): password: str                   # SCHEMA</code></pre>
<div class="note">That difference <b>is</b> the security boundary. The plain password exists only inside the schema, on its way to being hashed. It never reaches the model, so it never reaches the database.</div>
<p><code>RequestModel</code> is a small base class for everything a client sends. It rejects the odd characters that are legal in JSON but that PostgreSQL can't store, which used to cause a 500.</p>

<div class="file">backend/app/schemas/user_schemas.py — password rules</div>
<pre><code>PASSWORD_RULES = [
    (r"[a-z]", "a lowercase letter"),
    (r"[A-Z]", "an uppercase letter"),
    (r"\\d", "a number"),
    (r"[^A-Za-z0-9]", "a special character"),
]
PASSWORD_MIN_LENGTH = 8
...
def check_password_strength(value: str) -&gt; str:
    ...
    missing = [label for pattern, label in PASSWORD_RULES if not re.search(pattern, value)]
    if missing:
        raise ValueError("Password must contain " + ", ".join(missing))
    return value</code></pre>
<p>Each rule is a pattern plus the wording for the error, so the API can say exactly what's missing. Raising <code>ValueError</code> becomes a 422. Register, reset and change password all call this <b>one</b> function, because a reset page with weaker rules is a classic way around a password policy.</p>

<div class="file">backend/app/schemas/user_schemas.py — one email, one spelling</div>
<pre><code>def normalize_email(value: str) -&gt; str:
    ...
    return value.strip().lower()</code></pre>
<p>Every schema with an email runs it. Doing this at the edge means no endpoint has to remember.</p>

<div class="file">backend/app/schemas/user_schemas.py — login</div>
<pre><code>class UserLogin(RequestModel):
    email: str
    password: str

    @field_validator("email")
    @classmethod
    def lowercase_email(cls, value: str) -&gt; str:
        return normalize_email(value)</code></pre>
<h4>Why UserLogin has no password rules</h4>
<p>Someone whose password predates a rule could never log in. And a 422 saying "must contain an uppercase letter" tells an attacker their guess couldn't possibly be right — filtering their list for free. Validate where a value is <b>chosen</b>, not where it's <b>checked</b>.</p>

<h4>UserOut</h4>
<p>The shape of a user in a reply. Note what's missing: <b>no password_hash</b>. The endpoint returns the whole User object and only the listed fields survive. <code>from_attributes: True</code> lets Pydantic read a normal Python object rather than a dict.</p>

<div class="file">backend/app/schemas/activity_schemas.py — ActivityCreate</div>
<pre><code>class ActivityCreate(RequestModel):
    activity_type: str = Field(min_length=1, max_length=50)
    distance_km: Optional[float] = Field(default=None, gt=0, le=1000)
    duration_min: float = Field(gt=0, le=10080)
    rpe: int = Field(ge=1, le=10)
    avg_hr: Optional[int] = Field(default=None, ge=30, le=230)
    date: Optional[SessionDate] = None  # defaults to today if omitted
    notes: Optional[str] = Field(default=None, max_length=500)

    @model_validator(mode="after")
    def check_type_and_distance(self):
        sport = SPORTS.get(self.activity_type)
        if sport is None:
            raise ValueError(f"Unknown activity type '{self.activity_type}'")
        self.distance_km = sport.distance_to_store(self.distance_km)
        return self</code></pre>
<table><tr><th>Rule</th><th>Meaning</th></tr>
<tr><td>gt=0</td><td>greater than zero — a 0 km run makes no sense</td></tr>
<tr><td>ge=1, le=10</td><td>the RPE scale</td></tr>
<tr><td>le=10080</td><td>7 days in minutes — a sanity ceiling</td></tr>
<tr><td>SessionDate</td><td>not before 1900 and not in the future, with a day of slack for time zones ahead of the server</td></tr></table>

<h4>Field validator vs model validator</h4>
<p>A field validator checks one field alone. A <b>model</b> validator checks fields <i>against each other</i> — "a run needs a distance, a gym session must not have one." <code>mode="after"</code> means it runs once the individual checks have passed.</p>

<h4>Three schemas per thing</h4>
<table><tr><th>Schema</th><th>Direction</th><th>Rules</th></tr>
<tr><td>ActivityCreate</td><td>in</td><td>the essentials required</td></tr>
<tr><td>ActivityUpdate</td><td>in</td><td>everything optional (partial edit)</td></tr>
<tr><td>ActivityOut</td><td>out</td><td>what the client may see (no user_id)</td></tr></table>

<h3>Sports as objects</h3>
<p>The distance rule isn't in the schema. The schema looks the sport up and asks it.</p>
<div class="file">backend/app/domain/sports.py</div>
<pre><code>class Sport(ABC):
    name: str
    category: str

    @abstractmethod
    def distance_to_store(self, distance_km: Optional[float]) -&gt; Optional[float]:
...
class DistanceActivity(Sport):
    threshold_min_km: float
    default_threshold_pace: float

    def distance_to_store(self, distance_km: Optional[float]) -&gt; Optional[float]:
        if distance_km is None:
            raise ValueError(f"'{self.name}' requires a distance in km")
        return distance_km
...
class DurationActivity(Sport):
    def distance_to_store(self, distance_km: Optional[float]) -&gt; Optional[float]:
        # Dropped rather than rejected, even if a client sends one.
        return None</code></pre>
<p>Two kinds of sport, each with its own answer to "which distance should I keep?" A run without one raises an error. A yoga class quietly drops one: don't trust the client, but don't punish them.</p>
<p>This replaced <code>if activity_type in DISTANCE_TYPES</code> repeated around the code. Letting each type answer for itself is called <b>polymorphism</b>, and it means a new rule goes in one class rather than every <code>if</code>.</p>
<div class="file">backend/app/domain/sports.py — the registry</div>
<pre><code>SPORTS: Dict[str, Sport] = {
    sport.name: sport
    for sport in (
        DistanceActivity("run", "distance", 3.0, 5.5),  # 5:30 /km
        DistanceActivity("ride", "distance", 8.0, 2.0),  # 30 km/h
        DistanceActivity("swim", "distance", 0.4, 20.0),  # 2:00 /100m
...
DISTANCE_SPORTS: Dict[str, DistanceActivity] = {
    name: sport for name, sport in SPORTS.items() if isinstance(sport, DistanceActivity)
}</code></pre>
<p>The two numbers are the shortest effort worth judging pace from (3 km for a run, 400 m for a swim) and a default pace for someone with no history. <code>DISTANCE_SPORTS</code> is <b>derived</b> from <code>SPORTS</code>: 6 of the 28. Type the list twice and one day you'd update only one.</p>
<div class="note">The frontend still keeps its own copy, because a browser can't import a Python file. <code>test_frontend_contract.py</code> reads the TypeScript and fails if the sports or the message fields ever differ.</div>`,
  qs:[
   ["Why does UserLogin have no password rules?","People with older passwords would be locked out, and a 422 naming the missing rule tells an attacker their guess was impossible."],
   ["What does from_attributes: True do?","Lets Pydantic build the schema by reading attributes off a normal Python object, not just a dict."],
   ["Field validator vs model validator?","Field checks one field alone. Model checks fields against each other — 'runs need a distance, gym sessions must not'."],
   ["How would you add a new sport that has a distance?","One DistanceActivity line in SPORTS, with its minimum effort and default pace, and the matching entry in the frontend's list. The contract test fails until both are there."],
   ["Why lower-case emails in the schema rather than in each endpoint?","Every endpoint gets the same behaviour without having to remember it. One that forgot would lock people out."]
  ]
},
{
  n:6, title:"Passwords, registration and email codes", sub:"security.py · otp_service.py · email_service.py",
  body:`
<div class="file">backend/app/services/security.py</div>
<pre><code>def _to_bytes(password: str) -&gt; bytes:
    return password.encode()[:MAX_BCRYPT_BYTES]


class BcryptHasher:
    def hash(self, password: str) -&gt; str:
        return bcrypt.hashpw(_to_bytes(password), bcrypt.gensalt()).decode()

    def verify(self, password: str, password_hash: str) -&gt; bool:
        return bcrypt.checkpw(_to_bytes(password), password_hash.encode())</code></pre>
<p>A few lines, and they're the most security-critical in the app.</p>
<p><b>Hashing is a one-way blender.</b> <code>"Secret123!"</code> becomes <code>$2b$12$Xk9...</code> and cannot be reversed. Steal the database and you get smoothies, not fruit.</p>
<ul>
<li><b>Salted</b> — a random value is mixed in, so the same password hashes differently every time. Cracking one hash tells you nothing about another.</li>
<li><b>Deliberately slow</b> — billions of guesses per second become thousands. The <code>$12$</code> in the hash is the cost factor.</li>
</ul>
<p><code>verify</code> doesn't decrypt. It re-hashes your attempt <b>using the salt stored inside the existing hash</b> and compares the results.</p>
<div class="note"><b>Two dependency traps.</b> The app used to hash through a library called passlib, which broke on newer bcrypt versions, so the middleman went. Then bcrypt 5 began refusing passwords over 72 bytes, where older versions ignored the rest. <code>_to_bytes</code> makes that cut itself, or anyone with a long password would have been locked out.</div>

<div class="file">backend/app/services/security.py — someone who doesn't exist</div>
<pre><code>def check_password(password: str, stored_hash: Optional[str]) -&gt; bool:
    """verify_password, for an account that may not exist.

    A missing account costs the same work as a wrong password. Answering at
    once told anyone with a stopwatch which emails are registered.
    """
    matches = password_hasher.verify(password, stored_hash or _nobodys_hash())
    return matches and stored_hash is not None</code></pre>
<p>If an unknown email were refused at once and a known one took a quarter of a second, a stopwatch would reveal who has an account. So an unknown email is checked against a made-up hash, at the same cost.</p>

<div class="file">backend/app/api/auth.py — register</div>
<pre><code>@router.post("/register", response_model=UserOut, status_code=status.HTTP_201_CREATED)
def register(user: UserCreate, request: Request, db: Session = Depends(get_db)):
    rate_limit.enforce(request, "register", user.email)

    if db.query(User).filter(User.email == user.email).first():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Email already registered",
        )

    new_user = User(
        name=user.name,
        email=user.email,
        password_hash=hash_password(user.password),
        is_verified=False,
    )
    db.add(new_user)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Email already registered",
        ) from None
    db.refresh(new_user)

    send_otp_email(new_user.email, issue_otp(db, new_user.email))
    log.info("user registered", extra={"user_id": new_user.id})
    return new_user</code></pre>
<p>Two duplicate checks, on purpose. The first gives a clean 409. The second handles a double click: both requests can pass the first check, and then the database's unique rule stops one of them.</p>
<p>The account is committed <b>before</b> the email goes out, and it starts <b>unverified</b>.</p>

<h3>The six-digit code</h3>
<div class="file">backend/app/services/otp_service.py — the rules</div>
<pre><code>lifetime_minutes: int = 10
max_attempts: int = 5
resend_cooldown_seconds: int = 60</code></pre>
<div class="file">backend/app/services/otp_service.py — issue</div>
<pre><code>def issue_otp(db: Session, email: str, policy: OtpPolicy = OTP_POLICY) -&gt; str:
    # One active code per email: delete old ones so a resend invalidates
    # any previous (possibly intercepted) code.
    db.query(EmailOTP).filter(EmailOTP.email == email).delete()

    # secrets (not random) - cryptographically unpredictable digits.
    code = f"{secrets.randbelow(1_000_000):06d}"
    db.add(EmailOTP(
        email=email,
        code=code,
        expires_at=utc_in(minutes=policy.lifetime_minutes),
    ))
    db.commit()
    return code</code></pre>
<p><code>f"{secrets.randbelow(1_000_000):06d}"</code> is a number 0–999999 with leading zeros. <code>secrets</code>, not <code>random</code>, whose output can be predicted.</p>
<p><b>Deleting first</b> means only one code is ever valid, so an older one that somebody glimpsed is worthless.</p>

<div class="file">backend/app/services/otp_service.py — check</div>
<pre><code>def check_otp(db: Session, email: str, code: str, policy: OtpPolicy = OTP_POLICY) -&gt; str:
    """Returns 'ok', 'expired', 'locked', or 'wrong'."""
    otp = db.query(EmailOTP).filter(EmailOTP.email == email).first()
    if otp is None or utcnow() &gt; as_aware(otp.expires_at):
        return "expired"
    # Read before the commit below expires the row: a resend may delete it.
    otp_id, expected = otp.id, otp.code

    # Claim an attempt BEFORE comparing, with the limit inside the UPDATE.
    # Checking and incrementing separately let simultaneous guesses all read
    # the same count and all get past the limit.
    claimed = (
        db.query(EmailOTP)
        .filter(EmailOTP.id == otp_id, EmailOTP.attempts &lt; policy.max_attempts)
        .update({EmailOTP.attempts: EmailOTP.attempts + 1}, synchronize_session=False)
    )
    db.commit()
    if not claimed:
        return "locked"

    # Constant-time compare: a plain != leaks how many leading digits
    # matched through timing, which narrows a 6-digit space fast.
    if not secrets.compare_digest(expected, code):
        return "wrong"

    # Success: the code is single-use, so remove it immediately.
    db.query(EmailOTP).filter(EmailOTP.email == email).delete()
    db.commit()
    return "ok"</code></pre>
<h4>The race in "check, then count"</h4>
<p>The first version read the count, compared the code, then added one. Send ten guesses in the same instant and all ten read "0 attempts so far", so all ten got through.</p>
<p>Now the limit sits <b>inside the UPDATE</b>: "add one <i>if</i> it's still below five". The database handles those one at a time, so exactly five succeed. The attempt is also counted before the code is compared, so hanging up early doesn't help.</p>
<p><code>compare_digest</code> always takes the same time. A plain <code>==</code> stops at the first wrong digit, which leaks how many were right.</p>
<table><tr><th>Attack</th><th>Defence</th></tr>
<tr><td>guessing all million codes</td><td>5 attempts, even all at once</td></tr>
<tr><td>using an old code</td><td>10-minute expiry, deleted when a new one is sent</td></tr>
<tr><td>replaying a used code</td><td>deleted on success</td></tr>
<tr><td>flooding someone's inbox</td><td>60-second cooldown, 5 an hour</td></tr></table>

<h3>Sending the email</h3>
<div class="file">backend/app/services/email_service.py</div>
<pre><code>def pick_notifier() -&gt; Notifier:
    env = os.environ
    if env.get("RESEND_API_KEY"):
        sender = env.get("MAIL_FROM", "EnduranceHub &lt;onboarding@resend.dev&gt;")
        return ResendNotifier(env["RESEND_API_KEY"], sender)
    if env.get("BREVO_API_KEY"):
        return BrevoNotifier(env["BREVO_API_KEY"], env.get("MAIL_FROM", ""))
    if env.get("SMTP_HOST") and env.get("SMTP_USER") and env.get("SMTP_PASS"):
        return SmtpNotifier(
            env["SMTP_HOST"], env.get("SMTP_PORT", "465"), env["SMTP_USER"], env["SMTP_PASS"]
        )
    return ConsoleNotifier("NO MAIL TRANSPORT CONFIGURED")</code></pre>
<p>Four classes, one shape: each has <code>send(message)</code>. The first with credentials wins. With none, the code is printed on your own screen, so sign-up works on a laptop with no mail account. In production the code is <b>withheld</b> from the logs, since anyone who can read them could take over the account.</p>
<p><b>Delivery never raises.</b> If it did, a mail outage would return 500 for an account that was in fact created.</p>
<div class="note"><b>The production bug worth telling.</b> Gmail SMTP worked locally and failed on Render with <code>[Errno 101] Network is unreachable</code>. Cloud hosts block outbound mail ports as anti-spam. Fixed by sending through an email company's HTTPS API, because port 443 is never blocked.</div>`,
  qs:[
   ["Why are two hashes of the same password different?","Each includes a random salt. Without it, identical passwords produce identical hashes and cracking one cracks them all."],
   ["Why spend time hashing for an email that has no account?","So the reply takes equally long either way. A quick 'no' would tell a stopwatch which emails are registered."],
   ["Why put the attempt limit inside the UPDATE?","Checking and counting as two steps lets simultaneous guesses all read the same count and all pass. One conditional UPDATE can only succeed five times."],
   ["Why is a 6-digit code safe?","Alone it isn't. The 5-attempt lockout, 10-minute expiry and single use are what make it safe."],
   ["Why must email delivery never raise?","The account row is already committed. Raising would report failure for an account that exists, and the email would then be taken."]
  ]
},
{
  n:7, title:"Tokens and protecting routes", sub:"token_service.py · auth_services.py · dependencies.py",
  body:`
<h3>Why a token</h3>
<p>The server is stateless, so each request must prove who you are. Not with the password: it never expires, and it would cross the network hundreds of times a day. You want something <b>temporary, disposable, and not your password</b>.</p>

<h3>What a JWT actually is</h3>
<pre><code>header . payload . signature
eyJhbGci… . eyJzdWIi… . SflKxwRJ…</code></pre>
<table><tr><th>Part</th><th>Contents</th></tr>
<tr><td>header</td><td>which algorithm</td></tr>
<tr><td>payload</td><td>who (sub), type, a unique id (jti), issued (iat), expires (exp)</td></tr>
<tr><td>signature</td><td>computed from header + payload + SECRET_KEY</td></tr></table>
<div class="note">The payload is <b>readable by anyone</b> — encoded, not encrypted. Never put secrets in it. What it <i>is</i> is <b>unforgeable</b>: change one character and the signature stops matching, and you can't compute a new one without the key.</div>

<div class="file">backend/app/services/token_service.py</div>
<pre><code>class PyJwtTokenService:
    def __init__(self, secret_key: str):
        self._secret_key = secret_key

    def encode(self, claims: dict) -&gt; str:
        return jwt.encode(claims, self._secret_key, algorithm=ALGORITHM)

    def decode(self, token: str) -&gt; Optional[dict]:
        try:
            return jwt.decode(
                token,
                self._secret_key,
                algorithms=[ALGORITHM],
                options={"verify_iat": False},
            )
        except jwt.PyJWTError:
            return None</code></pre>
<p><code>algorithms=[ALGORITHM]</code> is not decoration. If the token could choose its own algorithm, an attacker would choose "none" and skip the signature.</p>

<h3>Two tokens, two jobs</h3>
<table><tr><th></th><th>Access</th><th>Refresh</th></tr>
<tr><td>Lives</td><td>30 minutes</td><td>30 days</td></tr>
<tr><td>Sent</td><td>with every request</td><td>only to /refresh</td></tr>
<tr><td>If stolen</td><td>useful for half an hour at most</td><td>works once, and the theft shows</td></tr></table>
<p>The frontend swaps the refresh token for a new pair whenever the access token runs out, so you stay logged in without noticing.</p>
<div class="file">backend/app/api/auth.py — refresh</div>
<pre><code>claims = decode_token(payload.refresh_token, REFRESH)
if claims is None or refresh_token_spent(db, claims):
    raise HTTPException(status_code=401, detail="Invalid or expired refresh token")

# The account must still exist and still be usable.
user = db.query(User).filter(User.email == claims["sub"]).first()
if user is None or not user.is_verified or session_ended(user, claims):
    raise HTTPException(status_code=401, detail="Invalid or expired refresh token")

if not spend_refresh_token(db, claims):
    raise HTTPException(status_code=401, detail="Invalid or expired refresh token")
return create_token_pair(user.email)</code></pre>
<p>Every refresh <b>burns</b> the token it used. If a thief copies one and uses it first, your next refresh fails and you're logged out. Silent theft becomes a visible event, and logging in again and choosing "log out everywhere" shuts the thief out.</p>
<div class="file">backend/app/services/auth_services.py — burning a token</div>
<pre><code>def spend_refresh_token(db: Session, payload: dict) -&gt; bool:
    ...
    db.add(RevokedToken(
        jti=payload["jti"],
        expires_at=datetime.fromtimestamp(payload["exp"], timezone.utc),
    ))
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        return False
    return True</code></pre>
<p>The token's id is the primary key of <code>revoked_tokens</code>. Two requests spending the same token both try to insert it, and the database lets one win.</p>

<h3>Who is calling?</h3>
<div class="file">backend/app/dependencies.py — get_current_user</div>
<pre><code>def get_current_user(
    token: str = Depends(oauth2_scheme),
    db: Session = Depends(get_db),
) -&gt; User:
    """Resolves the caller, or raises 401.

    Five checks, cheapest first - signature and expiry, correct token type,
    not revoked, the account still exists, and it has not ended its sessions. A token stays
    cryptographically valid for its full lifetime even after the account is
    deleted, so the database has the final word, not the token.
    """
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )

    payload = decode_token(token, ACCESS)
    if payload is None:
        raise credentials_exception

    email = payload.get("sub")
    if email is None:
        raise credentials_exception

    user = db.query(User).filter(User.email == email).first()
    if user is None or session_ended(user, payload):
        raise credentials_exception

    return user</code></pre>
<ul>
<li><b>A dependency with its own dependencies.</b> FastAPI resolves the whole chain before your endpoint runs, and hands it a full User.</li>
<li><b>One error for every failure.</b> Expired, forged, revoked, deleted account: all identical, so an attacker can't learn which check failed.</li>
<li><b>The database has the final word.</b> A token stays mathematically valid after the account is gone, so the account is looked up every time.</li>
</ul>

<h3>Logging out</h3>
<table><tr><th>Action</th><th>How it works</th></tr>
<tr><td>Log out</td><td>the refresh token is burned in the database, the access token goes on a list in Redis until it would have expired</td></tr>
<tr><td>Log out everywhere, change password, reset password</td><td><code>sessions_valid_from</code> is set to now, and every older token is dead</td></tr></table>
<div class="file">backend/app/services/auth_services.py</div>
<pre><code>def session_ended(user: User, payload: dict) -&gt; bool:
    """True when the user has ended every session this token belongs to."""
    if user.sessions_valid_from is None:
        return False
    return float(payload.get("iat") or 0) &lt; as_aware(user.sessions_valid_from).timestamp()</code></pre>
<p>One date per user instead of a list of tokens: ending a thousand sessions is a single write.</p>
<div class="note">What lives where was decided by asking "what if Redis restarts?" Losing the access list costs 30 minutes at most. Losing the refresh list would bring 30-day tokens back to life, so that one is in PostgreSQL.</div>

<div class="file">backend/app/api/auth.py — login</div>
<pre><code>rate_limit.enforce(request, "login", credentials.email)

account_service.purge_expired_accounts(db)

user = db.query(User).filter(User.email == credentials.email).first()

stored_hash = user.password_hash if user else None
if not check_password(credentials.password, stored_hash) or user is None:
    log.info("failed login", extra={"ip": rate_limit.client_ip(request)})
    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Incorrect email or password",
    )

# Correct password but unverified email -&gt; 403 tells the frontend
# to switch to the OTP screen.
if not user.is_verified:
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Email not verified",
    )

log.info("login", extra={"user_id": user.id})
return create_token_pair(user.email)</code></pre>
<p>The rate limit comes <b>first</b>, before the slow password check, so an attack can't use up the CPU either. Unknown email and wrong password give the identical 401. The 403 is separate on purpose: the frontend reads it and opens the code screen.</p>

<h3>Deleting an account</h3>
<p>An account is always in one state: unverified, active, pending deletion, or purged. The allowed moves are a table:</p>
<div class="file">backend/app/domain/account.py</div>
<pre><code>TRANSITIONS: Dict[Tuple[AccountState, AccountEvent], AccountState] = {
    (_S.UNVERIFIED, _E.VERIFY): _S.ACTIVE,
    (_S.UNVERIFIED, _E.RESET_PASSWORD): _S.ACTIVE,
    (_S.ACTIVE, _E.RESET_PASSWORD): _S.ACTIVE,
    (_S.ACTIVE, _E.REQUEST_DELETION): _S.PENDING_DELETION,
    (_S.PENDING_DELETION, _E.RESET_PASSWORD): _S.PENDING_DELETION,
    (_S.PENDING_DELETION, _E.CANCEL_DELETION): _S.ACTIVE,
    (_S.PENDING_DELETION, _E.PURGE): _S.PURGED,
}</code></pre>
<p>Anything not in the table is an <code>IllegalTransition</code>. Asking to delete only sets a date, and you can cancel for 5 days. It needs the password again, so a stolen token alone can't destroy data. Expired accounts are purged at startup and at each login, children first, so no activity ever points at a missing user.</p>`,
  qs:[
   ["Can someone forge a token claiming to be you?","No. They can build header and payload, but the signature needs SECRET_KEY. Verification fails → 401."],
   ["Is a JWT encrypted?","No, encoded. Anyone can read the payload. It's tamper-proof, not secret."],
   ["Why two tokens instead of one long one?","The one sent everywhere is only useful for 30 minutes if it leaks. The long-lived one is rarely sent, can be cancelled, and works once."],
   ["Why is the refresh list in PostgreSQL and the access list in Redis?","Redis may lose its memory. That's fine for tokens that die within 30 minutes, not for ones that last 30 days."],
   ["How does 'log out everywhere' work without a list of sessions?","A date on the user. Any token issued before it is refused."],
   ["Why does deleting an account need the password again?","So a stolen but still-valid token can't destroy someone's data on its own."]
  ]
},
{
  n:8, title:"Activities and ownership", sub:"api · service · repository — the security-critical path",
  body:`
<p>Logging a session passes through three files, each knowing one thing: the <b>endpoint</b> knows HTTP, the <b>service</b> knows the rules, the <b>repository</b> knows SQL. Part 15 explains the split. Here is what they do.</p>

<div class="file">backend/app/repositories/activities.py — ownership</div>
<pre><code>def _owned(self, user_id: int):
    return self._db.query(Activity).filter(Activity.user_id == user_id)
...
def get(self, user_id: int, activity_id: int, for_update: bool = False) -&gt; Optional[Activity]:
    # Filtering by BOTH ids means users can never touch each other's
    # activities - a wrong owner looks identical to "not found".
    if not 0 &lt; activity_id &lt;= MAX_ID:
        return None
    query = self._owned(user_id).filter(Activity.id == activity_id)
    if for_update:
        # Held until commit. Without it two edits could both pass the
        # If-Match check before either had written.
        query = query.with_for_update()
    return query.first()</code></pre>
<div class="note">This is the most important code in the app. Filtering on <b>both</b> id and user_id means another user's activity is <i>not found</i> — the query physically cannot return it. Every method asks for the owner first, so forgetting whose data you're reading isn't possible by accident.</div>
<h4>Why 404 and not 403</h4>
<p>403 says "this exists, but it isn't yours" — which confirms it exists. 404 makes someone else's data indistinguishable from data that never existed.</p>

<div class="file">backend/app/api/activities.py — create, the heart of it</div>
<pre><code># user_id comes from the verified token, never from the request body -
# clients cannot log activities as someone else.
fields = {**payload.model_dump(), "date": payload.date or today}
    ...
    activity = activity_service.log_session(uow, current_user.id, fields)</code></pre>
<p>If ownership came from the request body, anyone could log activities into your account by editing the JSON.</p>
<p><code>payload.date or today</code>: the date is optional, and <code>today</code> is today <b>where you are</b>. The server's clock is UTC, so at 2 a.m. in India it still thinks it's yesterday. The browser sends its time zone in an <code>X-Timezone</code> header.</p>

<div class="file">backend/app/services/activity_service.py — the service</div>
<pre><code>def log_session(uow: UnitOfWork, user_id: int, fields: Dict[str, Any]) -&gt; Any:
    activity = uow.activities.add(user_id, **fields)
    uow.record(ActivityLogged(user_id, activity.id))
    uow.commit()
    return activity</code></pre>

<h3>The retry problem</h3>
<p>You press save in a tunnel. The server saves the run, but the reply never arrives. You press save again. Now you have two runs.</p>
<div class="file">frontend/src/api/endpoints.ts</div>
<pre><code>export const createActivity = (body: ActivityInput, key: string = crypto.randomUUID()) =&gt;
  request&lt;Activity&gt;("POST", "/activities", body, { "Idempotency-Key": key });</code></pre>
<p>Each intention to save gets a random key. The server remembers the answer for a day, and the same key again gets the <b>same answer</b> without saving twice. Doing something twice with the effect of once is called <b>idempotent</b>.</p>
<div class="file">backend/app/services/idempotency.py — claim first, work second</div>
<pre><code>if cache.claim(key, {"request": fingerprint}, PENDING_SECONDS):
    return None</code></pre>
<p>The key is claimed <i>before</i> the work. Look first and save later, and two simultaneous retries would both find nothing.</p>

<h3>Listing, page by page</h3>
<div class="file">backend/app/repositories/activities.py — page</div>
<pre><code>if after:
    day, last_id = after
    # Matches the ORDER BY below: strictly older by date, or the
    # same date with a lower id.
    query = query.filter(
        (Activity.date &lt; day) | ((Activity.date == day) &amp; (Activity.id &lt; last_id))
    )
query = query.order_by(Activity.date.desc(), Activity.id.desc())
if not after:
    query = query.offset(offset)
return query.limit(limit).all()</code></pre>
<table><tr><th>Way</th><th>How it finds page 50</th></tr>
<tr><td>offset</td><td>reads and throws away 49 pages first</td></tr>
<tr><td>cursor</td><td>"continue after this date and id", straight there through the index</td></tr></table>
<p>The cursor travels in the <code>X-Next-Cursor</code> header. The second sort key (<code>id</code>) breaks ties, so two sessions on one date keep a stable order and no page repeats a row. The page size is capped at 200 whatever the client asks for.</p>

<div class="file">backend/app/services/activity_service.py — editing</div>
<pre><code>def edit_session(
    uow: UnitOfWork, user_id: int, activity_id: int, changes: Dict[str, Any],
    expected_version: Optional[str] = None,
) -&gt; Any:
    activity = _find_current(uow, user_id, activity_id, expected_version)
    merged = {
        "activity_type": activity.activity_type, "distance_km": activity.distance_km, **changes,
    }
    # Checked against the final state of the session: changing only the type
    # can make the distance it already has wrong.
    try:
        merged["distance_km"] = sport_named(merged["activity_type"]).distance_to_store(
            merged["distance_km"]
        )
    except ValueError as exc:
        raise InvalidActivity(str(exc)) from None

    for field, value in merged.items():
        setattr(activity, field, value)
    uow.record(ActivityUpdated(user_id, activity.id))
    uow.commit()
    return activity</code></pre>
<p>The endpoint passes only the fields the client actually sent (<code>exclude_unset=True</code>). Send <code>{"rpe": 9}</code> and everything else is untouched.</p>
<p>The rule about distance is checked against the <b>merged</b> result, because turning a run into yoga makes the distance it already had wrong.</p>

<h3>Two devices, one session</h3>
<div class="file">backend/app/services/activity_service.py — version_of and the check</div>
<pre><code>def version_of(activity: Any) -&gt; str:
    ...
    stamp = activity.updated_at.isoformat() if activity.updated_at else "0"
    return 'W/"' + hashlib.sha256(f"{activity.id}:{stamp}".encode()).hexdigest()[:24] + '"'
    ...
    activity = find(uow, user_id, activity_id, for_update=True)
    wanted = (expected_version or "*").strip()
    if wanted != "*" and wanted != version_of(activity):
        raise StaleActivity
    return activity</code></pre>
<p>Each reply carries a version, called an <b>ETag</b>. A client can send it back as <code>If-Match</code>: "change this only if it's still the version I saw". If your phone edited it meanwhile, the laptop gets a 412 instead of silently undoing the phone's work. <code>for_update</code> locks the row during the check, so two edits can't both pass it. The API supports this; your frontend doesn't send it yet.</p>
<p>Delete returns 204 with no body: done, nothing to say.</p>`,
  qs:[
   ["Which line stops one user reading another's data?","The filter on user_id inside the repository. A wrong owner simply finds nothing."],
   ["Why 404 instead of 403?","403 confirms the record exists. Existence is information worth hiding."],
   ["Why does user_id come from the token, not the body?","Anything in the body is client-controlled. Taking it from the verified token makes impersonation impossible."],
   ["The reply is lost and you press save again. Why isn't the run saved twice?","Both requests carry the same Idempotency-Key. The second gets the stored answer instead of doing the work again."],
   ["Why is a cursor faster than an offset on a deep page?","An offset reads and discards every skipped row. A cursor jumps to the right place through the (user_id, date) index."],
   ["What would break without exclude_unset=True?","Every field the client left out would look like an intentional None, so a small edit would try to wipe the rest."]
  ]
},
{
  n:9, title:"The analytics engine", sub:"analytics.py · domain/metrics.py · pacing.py · rpe.py · streaks.py",
  body:`
<h3>Let the database add up</h3>
<p>The first version loaded your entire history into Python and looped over it. The dashboard asked several questions, so it read everything several times. Now PostgreSQL does the sums and sends back one answer.</p>
<div class="file">backend/app/repositories/activities.py</div>
<pre><code>HAS_DISTANCE = and_(Activity.distance_km.isnot(None), Activity.distance_km &gt; 0)
_KM = case((HAS_DISTANCE, Activity.distance_km), else_=0.0)
_LOAD = Activity.duration_min * Activity.rpe
        ...
        row = (
            self._db.query(
                func.count(Activity.id),
                func.sum(Activity.duration_min),
                func.sum(Activity.rpe),
                func.sum(_KM),
                func.sum(case((HAS_DISTANCE, Activity.duration_min), else_=0.0)),
                func.max(case((HAS_DISTANCE, Activity.distance_km), else_=None)),
                func.sum(case((HAS_DISTANCE, 1), else_=0)),
            )
            .filter(Activity.user_id == user_id)
            .one()
        )</code></pre>
<p>Measured: with 25 times as many athletes in the database, a dashboard took 33 ms instead of 32. Every query starts from an index on the user, so other people's data is never touched.</p>

<h3>Training load — the headline metric</h3>
<pre><code>load = duration_min × rpe</code></pre>
<p>The <b>session-RPE</b> method. It works for <i>every</i> sport, which is why it — not distance — is what everything else builds on. A 45-minute gym session at RPE 8 scores 360, directly comparable to a run.</p>

<div class="file">backend/app/api/analytics.py — summary</div>
<pre><code>return {
    "total_activities": t.sessions,
    "total_distance_km": round(t.km, 2),
    "total_duration_min": round(t.minutes, 1),
    "avg_pace_min_per_km": round(t.distance_minutes / t.km, 2) if t.km else None,
    "avg_rpe": round(t.rpe_sum / t.sessions, 1) if t.sessions else None,
    "longest_activity_km": round(t.longest_km, 2),
    "distance_sessions": t.distance_sessions,
    "other_sessions": t.sessions - t.distance_sessions,
}</code></pre>
<div class="note"><b>Pace divides distance minutes by distance, not total minutes.</b> Include a 55-minute strength session and your minutes-per-km would be ruined, though you covered no ground.</div>

<h3>Weeks</h3>
<div class="file">backend/app/api/analytics.py</div>
<pre><code>this_monday = today - timedelta(days=today.weekday())
window_start = this_monday - timedelta(weeks=weeks - 1)</code></pre>
<p><code>weekday()</code> is 0 on Monday, so subtracting it lands on this week's Monday. The database returns totals per <b>day</b> and Python groups them into weeks, because every database writes "start of week" differently.</p>

<h3>Records</h3>
<p>Three different populations, deliberately. Longest <b>distance</b> only makes sense for distance sports. Longest <b>session</b> spans everything — a three-hour football match counts. Best <b>pace</b> needs at least 1 km, so a sprint can't win, and only looks at your main sport. Across sports, a slow bike ride beats your fastest run.</p>

<div class="file">backend/app/domain/streaks.py</div>
<pre><code>days = sorted(set(active_days))
if not days:
    return Streaks(0, 0)

longest = run = 1
for earlier, later in zip(days, days[1:]):
    run = run + 1 if (later - earlier).days == 1 else 1
    longest = max(longest, run)

day_set = set(days)
day = today if today in day_set else today - timedelta(days=1)
current = 0
while day in day_set:
    current += 1
    day -= timedelta(days=1)
return Streaks(current, longest)</code></pre>
<p><code>zip(days, days[1:])</code> pairs each day with the next. The <code>set</code> makes three sessions in one day count once. If you haven't logged <i>today</i> yet, counting starts from yesterday, so your streak isn't broken at 9 a.m. before your evening run.</p>

<h3>Is this week too much? ACWR, monotony, strain</h3>
<div class="file">backend/app/domain/metrics.py — what every metric is given</div>
<pre><code>@dataclass(frozen=True)
class TrainingHistory:
    # The last WINDOW_DAYS days, today first, rest days as zero.
    daily_load: Tuple[float, ...]
    daily_km: Tuple[float, ...]
    # Days since the first session ever logged, not just within the window.
    history_days: int

    @property
    def acute_load(self) -&gt; float:
        return sum(self.daily_load[:7])

    @property
    def chronic_load(self) -&gt; float:
        return sum(self.daily_load) / 4  # 28 days as a weekly average</code></pre>
<div class="file">backend/app/domain/metrics.py — Acwr</div>
<pre><code>class Acwr:
        ...
        if history.history_days &lt; 14 or history.chronic_load &lt;= 0:
            return MetricResult(None, "building baseline")
        ratio = round(history.acute_load / history.chronic_load, 2)
        if ratio &lt; 0.8:
            return MetricResult(ratio, "detraining")
        if ratio &lt;= 1.3:
            return MetricResult(ratio, "optimal")
        if ratio &lt;= 1.5:
            return MetricResult(ratio, "elevated")
        return MetricResult(ratio, "spike")</code></pre>
<p>This week against your usual week: the <b>acute:chronic workload ratio</b>. Rest days count as zeros, because rest is real training data. With under 14 days of history the ratio is noise, so it's withheld.</p>
<div class="file">backend/app/domain/metrics.py — Monotony</div>
<pre><code>week = history.daily_load[:7]
mean = sum(week) / 7
if mean == 0:
    return MetricResult(None, "no training logged this week")
if sum(1 for load in week if load &gt; 0) &lt; 3:
    return MetricResult(None, "needs 3+ training days")
sd = statistics.pstdev(week)
if sd == 0:
    return MetricResult(5.0, "too uniform")
ratio = round(mean / sd, 2)
if ratio &lt; 1.5:
    return MetricResult(ratio, "good variation")
return MetricResult(ratio, "moderate" if ratio &lt; 2.0 else "too uniform")</code></pre>
<div class="note"><b>The two edge cases worth quoting.</b> Identical load every day gives a spread of 0 — that's <i>maximum</i> monotony, not an absence of it; my first version had that exactly backwards. And with fewer than 3 training days the ratio is meaningless, so it's withheld rather than reported wrong.</div>
<p><b>Strain</b> is weekly load × monotony: a lot of work, all the same.</p>
<div class="file">backend/app/domain/metrics.py — the registry</div>
<pre><code>METRICS: Dict[str, Metric] = {m.name: m for m in (Acwr(), Monotony(), Strain(), Mileage())}</code></pre>
<p>Each metric is one small class in this list. <code>/analytics/{name}</code> serves whatever is in it, so adding a metric touches nothing else.</p>

<h3>Threshold pace — three tiers</h3>
<p>Your threshold is the pace you could hold for about an hour. The app estimates it from the last 90 days.</p>
<table><tr><th>Tier</th><th>Source</th></tr>
<tr><td>personal</td><td>fastest session of 15 minutes or more past the sport's minimum distance</td></tr>
<tr><td>estimated</td><td>fastest shorter effort (8 minutes or more), corrected</td></tr>
<tr><td>default</td><td>a generic value — no history at all</td></tr></table>
<div class="file">backend/app/domain/pacing.py — the correction</div>
<pre><code>def hour_pace(self) -&gt; float:
    """This pace, corrected to what the athlete could hold for an hour."""
    return self.pace * min((TARGET_MINUTES / self.duration_min) ** PACE_EXPONENT, MAX_FACTOR)</code></pre>
<p>You hold a faster pace for 10 minutes than for an hour, so a short effort overstates fitness. A 14-minute effort is slowed by about 9%, and never by more than 15%. The 90-day window stops last year's best making every run after a break look too easy.</p>
<div class="note"><b>Why it matters:</b> an easy 2 km jog at 8:30/km scores <b>RPE 3</b> against the generic 5:30 threshold — "very easy". Against a beginner's own threshold of 7:38 it scores <b>RPE 7</b>. The generic pace is a fit runner's, so it made every beginner look like they weren't trying.</div>
<p>Each answer says which tier it came from, so the screen can admit when a number isn't personal yet.</p>

<h3>Suggesting an RPE</h3>
<div class="file">backend/app/domain/rpe.py — try the best evidence first</div>
<pre><code>ESTIMATORS: Tuple[RpeEstimator, ...] = (
    HeartRateReserve(), PercentOfMaxHr(), PaceAgainstThreshold(),
)


def suggest_rpe(session: Session, athlete: Athlete) -&gt; Optional[Suggestion]:
    for estimator in ESTIMATORS:
        suggestion = estimator.estimate(session, athlete)
        if suggestion is not None:
            return suggestion
    return None</code></pre>
<table><tr><th>Estimator</th><th>Needs</th><th>Formula</th></tr>
<tr><td>Heart rate reserve</td><td>average, resting and max HR</td><td>(avg − rest) / (max − rest) × 10</td></tr>
<tr><td>% of max HR</td><td>average and max HR</td><td>(% − 50) / 5</td></tr>
<tr><td>Pace</td><td>distance, time, threshold</td><td>1 + 9 × (threshold / pace − 0.55) / 0.5</td></tr></table>
<p>Without a measured max heart rate it uses 208 − 0.7 × age. Heart rate wins when it can, because it measures how hard your body worked rather than how fast you went. Each estimator that lacks its data returns None and the next one tries. That pattern is a <b>chain of responsibility</b>.</p>
<p>The browser asks <code>POST /activities/suggest-rpe</code> while you type. It's a POST though it changes nothing, because heart rate is health data and web addresses end up in logs.</p>`,
  qs:[
   ["Why is training load the headline metric rather than distance?","duration × RPE works for every sport. Distance is meaningless for a gym session or a football match."],
   ["Why do the sums in SQL rather than Python?","Only the answer crosses the network, not the history. Ten years of sessions cost about the same as ten."],
   ["Why does average pace divide by distance-sport time only?","Otherwise gym time, covering no distance, inflates your minutes-per-km and makes the number meaningless."],
   ["Zero variance in daily load — what should monotony report?","Maximum monotony. The spread is 0 so the ratio is infinite; reporting 'not enough variation' is exactly backwards."],
   ["How do you add a new metric?","Write one class with a name and a compute method and add it to METRICS. /analytics/{name} serves it without a new endpoint."],
   ["Why does the streak look at yesterday if today is empty?","So your streak isn't reported broken at 9am, before you've done your evening session."]
  ]
},
{
  n:10, title:"The frontend", sub:"React + TypeScript — the code that matters",
  body:`
<p>A React app in TypeScript: <code>landing/</code>, <code>auth/</code> and <code>dashboard/</code> hold the screens, <code>components/</code> the shared pieces, <code>api/</code> talks to the backend, <code>lib/</code> holds the logic that needs no screen. Vite turns it into a few static files, which FastAPI serves.</p>

<h3>Why FastAPI serves it</h3>
<p>Page and API share one address, so CORS disappears. It also gives the page a real origin, which the browser's password manager requires: opened as a <code>file://</code> it would have none.</p>

<h3>One set of data</h3>
<p>The dashboard keeps everything the server sent in one piece of state and passes it down to each card. One refresh replaces all of it, so no widget can disagree with another. React redraws whatever depends on what changed.</p>

<h3>The fetch wrapper — the most reused function</h3>
<div class="file">frontend/src/api/client.ts — request</div>
<pre><code>const headers: Record&lt;string, string&gt; = { "Content-Type": type, ...extraHeaders };
const token = accessToken();
if (token) headers.Authorization = \`Bearer \${token}\`;
...
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
if (zone) headers["X-Timezone"] = zone;
...
const resp = await send(path, { method, headers, body: body instanceof Blob ? body : body &amp;&amp; JSON.stringify(body) });

if (resp.status === 401 &amp;&amp; !NO_REFRESH.includes(path)) {
  if (!retried &amp;&amp; (await refreshSession())) return request&lt;T&gt;(method, path, body, extraHeaders, true);
  clearTokens();
  onSessionExpired();
  throw new ApiError("Session expired - please log in again", 401);
}

if (resp.status === 204) return undefined as T;</code></pre>
<h4>Every line earns its place</h4>
<ul>
<li><b>Relative paths</b> — the page and the API share an origin.</li>
<li><b>Token attached in one place.</b> Dozens of calls, one place that knows about auth.</li>
<li><b>The time zone goes along</b> because the server runs in UTC and needs to know which day "today" is for you.</li>
<li><b>401 → refresh once, then log out</b>, except on login itself, where a 401 means "wrong password".</li>
<li><b>204 returns early</b> — it has no body, and parsing an empty body throws.</li>
<li><b>ApiError carries the status</b> so callers can branch. That's how a 403 at login opens the code screen instead of showing an error.</li>
</ul>

<h3>Five requests, one refresh</h3>
<div class="file">frontend/src/api/client.ts</div>
<pre><code>function refreshSession(): Promise&lt;boolean&gt; {
  const refresh = localStorage.getItem("refresh");
  if (!refresh) return Promise.resolve(false);
  refreshInFlight ??= requestNewTokens(refresh);
  return refreshInFlight;
}</code></pre>
<p>The dashboard fires its requests together, so they also expire together. Each refresh burns the previous token (part 7), so if all of them refreshed, one would win and the others would log you out. <code>??=</code> means "only if there isn't one already": they all wait for the same promise.</p>
<p>If the server can't be reached, that isn't a refusal, and you stay logged in. Treating the two alike used to log people out during every deploy.</p>

<h3>Loading the dashboard</h3>
<div class="file">frontend/src/api/endpoints.ts — getDashboard</div>
<pre><code>export async function getDashboard(weeks: number): Promise&lt;DashboardData&gt; {
  const [summary, weekly, records, streak, activities, status, thresholds, races] = await Promise.all([
    request&lt;Summary&gt;("GET", "/analytics/summary"),
    getWeekly(weeks),
    request&lt;Records&gt;("GET", "/analytics/records"),
    request&lt;Streak&gt;("GET", "/analytics/streak"),
    getActivities(),
    request&lt;LoadMetrics&gt;("GET", "/analytics/load-metrics"),
    request&lt;Thresholds&gt;("GET", "/analytics/thresholds"),
    request&lt;RacePrediction[]&gt;("GET", "/analytics/race-predictions"),
  ]);
  return { summary, weekly, records, streak, activities, status, thresholds, races };
}</code></pre>
<p><code>Promise.all</code> fires all eight requests <b>at once</b>. In parallel, the whole refresh costs about as long as the slowest one rather than the sum.</p>

<h3>Filtering happens in the browser</h3>
<div class="file">frontend/src/lib/activities.ts</div>
<pre><code>const SORTERS: Record&lt;Sort, (a: Activity, b: Activity) =&gt; number&gt; = {
  "date-desc": (a, b) =&gt; b.date.localeCompare(a.date) || b.id - a.id,
  "date-asc": (a, b) =&gt; a.date.localeCompare(b.date) || a.id - b.id,
  "dist-desc": (a, b) =&gt; (b.distance_km ?? 0) - (a.distance_km ?? 0),
  "load-desc": (a, b) =&gt; loadOf(b) - loadOf(a),
};
...
export function visibleActivities(all: Activity[], filter: Filter, scope: Scope, sort: Sort) {
  const monday = weekStart();
  const monthAgo = daysAgo(30);
  return all
    .filter((a) =&gt; {
      // Tabs filter by category, so "Strength" covers gym work, CrossFit,
      // calisthenics and HIIT in one click.
      if (filter !== "all" &amp;&amp; meta(a.activity_type).cat !== filter) return false;
      if (scope === "week") return a.date &gt;= monday;
      if (scope === "month") return a.date &gt;= monthAgo;
      if (scope === "notes") return Boolean(a.notes);
      return true;
    })
    .sort(SORTERS[sort]);
}</code></pre>
<p>Up to 200 activities are already in memory, so filtering is instant with no round trip. <code>|| b.id - a.id</code> is a tie-breaker: <code>localeCompare</code> returns 0 for equal dates, which counts as false, so the second comparison runs. <code>?? 0</code> guards gym sessions, which have no distance.</p>

<h3>User text — the XSS guard</h3>
<pre><code>{a.notes && &lt;div>{a.notes}&lt;/div>}</code></pre>
<div class="note">React inserts values as text, never as markup, so a note containing <code>&lt;script></code> is only ever shown. If one did <b>execute</b> — cross-site scripting — it could read your token out of localStorage. The Content-Security-Policy is the second guard: the browser refuses any script that isn't a file from this site.</div>

<h3>Remember me — where the password goes</h3>
<div class="file">frontend/src/lib/session.ts</div>
<pre><code>export async function rememberCredentials(email: string, password: string, name?: string) {
  localStorage.setItem(KEY, email);
  if (!window.PasswordCredential || !("credentials" in navigator)) return;
  try {
    await navigator.credentials.store(
      new window.PasswordCredential({ id: email, password, name: name || email }),
    );
  } catch { /* the user dismissed the prompt - nothing to do */ }
}</code></pre>
<p>Only the <b>email</b> goes in localStorage. The password is handed to the browser's own password manager, which encrypts it. Anything in localStorage is readable by any JavaScript on the page.</p>

<h3>The password generator</h3>
<div class="file">frontend/src/lib/password.ts</div>
<pre><code>const randomBelow = (n: number) =&gt; crypto.getRandomValues(new Uint32Array(1))[0]! % n;
...
export function generatePassword(length = 16): string {
  const sets = ["abcdefghijkmnopqrstuvwxyz", "ABCDEFGHJKLMNPQRSTUVWXYZ", "23456789", "!@#$%^&amp;*-_=+?"];
  const all = sets.join("");
  const pick = (set: string) =&gt; set.charAt(randomBelow(set.length));
  const chars = sets.map(pick);
  while (chars.length &lt; length) chars.push(pick(all));

  for (let i = chars.length - 1; i &gt; 0; i--) {
    const j = randomBelow(i + 1);
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }
  return chars.join("");
}</code></pre>
<ul>
<li><b>crypto.getRandomValues, never Math.random</b>, which can be predicted.</li>
<li><b>One character from each set first</b>, so it satisfies every rule <i>by construction</i> rather than by chance.</li>
<li><b>Then shuffled</b>, so position doesn't leak which set a character came from.</li>
<li><b>Look-alikes removed</b> (l, I, O, 0, 1) so it's readable if typed by hand.</li>
</ul>

<h3>Theming without a flash</h3>
<div class="file">frontend/public/theme.js</div>
<pre><code>(function () {
  var saved = localStorage.getItem("theme");
  if (saved &amp;&amp; saved !== "system") document.documentElement.setAttribute("data-theme", saved);
})();</code></pre>
<p>This runs before the page paints, so someone who chose light never sees a flash of dark. "System" sets no attribute, and the browser's own preference takes over. It's a separate file because the security policy allows no script inside the page.</p>

<h3>Phones and motion</h3>
<p>The layout is one page that reflows, not a separate mobile version. Numbers count up and sections slide in as they come on screen. If your device asks for <b>reduced motion</b>, they just appear.</p>

<h3>The Chart.js trap</h3>
<div class="file">frontend/src/styles.css</div>
<pre><code>.chart-box { position: relative; height: 280px; width: 100%; }</code></pre>
<p>With <code>maintainAspectRatio: false</code>, Chart.js sizes the canvas to its parent. If the parent has no height it sizes to the canvas, each resize feeds the next, and the chart grows forever. A fixed height breaks the loop.</p>`,
  qs:[
   ["Why does request() return early on 204?","A 204 has no body, and parsing an empty body throws."],
   ["Why must simultaneous requests share one refresh?","Each refresh burns the token it used. Several at once means one wins and the rest are refused, which would log you out."],
   ["What does Promise.all buy you?","Eight requests fire at once instead of one after another, so a refresh costs about as long as the slowest one rather than the sum."],
   ["What would happen if notes were inserted as HTML?","A note containing a script could execute — cross-site scripting, able to read the token out of localStorage."],
   ["Why is the password not stored in localStorage?","Any JavaScript on the page can read localStorage. The browser's password manager encrypts it and only offers it on this site."],
   ["Why does the theme script run in the head?","It must run before the first paint, otherwise a light-mode user sees a flash of the dark theme."]
  ]
},
{
  n:11, title:"Testing", sub:"conftest.py · pytest · fixtures · Vitest",
  body:`
<p>Manual testing checks what you remember to check, as the user you happen to be logged in as. It never catches "can user B read user A's data?" — because you only ever log in as yourself.</p>
<p>There are about 290 backend tests and 56 frontend ones.</p>

<div class="file">backend/conftest.py — before importing the app</div>
<pre><code>TEST_DB = f"./test_{uuid.uuid4().hex[:8]}.db"
os.environ["DATABASE_URL"] = os.environ.get("TEST_DATABASE_URL", f"sqlite:///{TEST_DB}")
os.environ["SECRET_KEY"] = "test-secret-not-used-anywhere-real-but-long-enough"
os.environ["ENVIRONMENT"] = "test"
os.environ["JSON_LOGS"] = "false"
os.environ["LOG_LEVEL"] = "WARNING"
os.environ["ANALYTICS_CACHE_SECONDS"] = "0"
...
os.environ.setdefault("SMTP_HOST", "")
os.environ.setdefault("SMTP_USER", "")
os.environ.setdefault("SMTP_PASS", "")</code></pre>
<h4>The critical detail: order</h4>
<p>The environment is set <b>before</b> the app is imported, because <code>app/config.py</code> reads it at import time. Set it afterwards and the tests would hit your real database.</p>
<p>Blank mail settings force console mode, so tests aren't sending mail through your SMTP account.</p>

<h4>Fixtures</h4>
<p>A fixture is named, reusable setup that a test requests by putting it in its arguments.</p>
<div class="file">backend/conftest.py — verified_user</div>
<pre><code>def verified_user(client, unique_email):
    """Registers, verifies and returns a ready-to-use account with its
    auth headers - the starting point for most tests."""
    password = "Secret123!"
    client.post("/register", json={"name": "Test Athlete", "email": unique_email, "password": password})
    resp = client.post("/verify-email", json={"email": unique_email, "code": read_otp(unique_email)})
    body = resp.json()
    token = body["access_token"]
    return {
        "email": unique_email,
        "password": password,
        "token": token,
        "refresh_token": body.get("refresh_token"),
        "headers": {"Authorization": f"Bearer {token}"},
    }</code></pre>
<p>Any test using it starts from "logged in". <code>read_otp</code> takes the code straight from the database: the test version of opening the inbox.</p>
<div class="file">backend/conftest.py — an automatic one</div>
<pre><code>@pytest.fixture(autouse=True)
def _reset_limits():
    """Rate limit counters must not leak between tests.

    Without this, the twentieth test to call /login would be rejected
    because the first nineteen already used the window - a real limiter
    doing its job, but it would make the suite order-dependent.
    """
    rate_limit.reset()</code></pre>
<p><code>autouse=True</code> means every test gets it without asking. Without this one, the rate limiter does its job and rejects a later test because earlier ones used up the allowance. The suite would then pass or fail depending on its order.</p>

<div class="file">backend/tests/test_activities.py — the test that matters most</div>
<pre><code>def test_users_cannot_see_or_touch_each_others_activities(client, verified_user):
    ...
    other_email = f"other_{uuid.uuid4().hex[:10]}@example.test"
    client.post("/register", json={"name": "B", "email": other_email, "password": "Secret123!"})
    token = client.post("/verify-email",
                        json={"email": other_email, "code": read_otp(other_email)}).json()["access_token"]
    other_h = {"Authorization": f"Bearer {token}"}
    ...
    assert all(a["id"] != mine["id"] for a in client.get("/activities", headers=other_h).json())
    assert client.get(f"/activities/{mine['id']}", headers=other_h).status_code == 404
    assert client.put(f"/activities/{mine['id']}", json={"rpe": 1}, headers=other_h).status_code == 404
    assert client.delete(f"/activities/{mine['id']}", headers=other_h).status_code == 404

    assert client.get(f"/activities/{mine['id']}", headers=owner_h).json()["rpe"] == 6</code></pre>
<div class="note">The second email is generated <b>inside the test</b>. A fixture returns the same value everywhere within one test, and <code>verified_user</code> already used <code>unique_email</code>, so both users would have got the same address.</div>
<p>The last line matters as much as the 404s: it proves the failed attempts didn't damage the original.</p>

<h3>Three kinds of test</h3>
<table><tr><th>Kind</th><th>Example</th><th>Good for</th></tr>
<tr><td>Pure logic</td><td><code>test_metrics.py</code>: numbers in, number out</td><td>many cases, instantly</td></tr>
<tr><td>Through the API</td><td><code>test_activities.py</code>: real requests, real database</td><td>proving the pieces fit</td></tr>
<tr><td>Races</td><td><code>test_otp_concurrency.py</code>: ten guesses released at the same moment</td><td>bugs you can't produce by clicking</td></tr></table>
<p>The race test only runs on PostgreSQL. SQLite lets one writer in at a time, so it can't show the bug.</p>

<h3>Tests that guard an agreement</h3>
<ul>
<li><code>test_frontend_contract.py</code> — the frontend's sports and fields match the backend's.</li>
<li><code>test_migrations.py</code> — migrations work on a database in the awkward state production was once in, not just an empty one.</li>
<li><code>csp.test.ts</code> — no page contains the inline scripts the security policy would block.</li>
</ul>

<h3>The frontend</h3>
<p>Vitest runs the real screens against a fake server, and clicks through them like a person: sign up, reset a password, log and edit a session. React Testing Library finds things by their visible label, so a test breaks when the user's experience breaks, not when the code moves.</p>

<h4>Others worth naming</h4>
<table><tr><th>Test</th><th>Proves</th></tr>
<tr><td>test_weak_passwords_are_rejected</td><td>each password rule on its own</td></tr>
<tr><td>test_login_ignores_the_strength_rules</td><td>401 not 422 — rules don't leak at login</td></tr>
<tr><td>test_otp_is_single_use</td><td>a used code can't be replayed</td></tr>
<tr><td>test_switching_to_a_duration_sport_clears_distance</td><td>the cross-field rule survives an edit</td></tr>
<tr><td>test_old_sessions_are_ignored</td><td>the 90-day threshold window works</td></tr></table>`,
  qs:[
   ["Why must DATABASE_URL be set before importing the app?","The config reads it at import time. Set it afterwards and the app has already chosen a database — your real one."],
   ["What is a fixture?","Named reusable setup a test requests by naming it in its arguments. verified_user gives you a registered, verified, logged-in account."],
   ["Which test would you show an interviewer first?","The cross-user isolation one — read, update and delete all return 404, and the owner's record is proven untouched afterwards."],
   ["Why reset the rate limiter between tests?","Otherwise early tests use up the allowance and later ones get 429, so the result depends on the order they run in."],
   ["Why does the OTP race test skip SQLite?","SQLite allows one writer at a time, so the simultaneous guesses that caused the bug can't happen there."]
  ]
},
{
  n:12, title:"Git and GitHub", sub:"commits · branches · pull requests · .gitignore",
  body:`
<h3>Git vs GitHub</h3>
<p><b>Git</b> is a program on your computer that records snapshots of your files. <b>GitHub</b> is a website that stores a copy. Git works offline; GitHub is where you publish.</p>

<h3>The three places a change can be</h3>
<table><tr><th>Place</th><th>Meaning</th></tr>
<tr><td>working tree</td><td>your actual files, as you edit them</td></tr>
<tr><td>staging area</td><td>changes marked for the next snapshot</td></tr>
<tr><td>repository</td><td>the snapshots themselves</td></tr></table>
<pre><code>git switch -c fix/streaks   # a new branch
git add -A                  # working tree → staging
git commit -m "..."         # staging      → repository
git push                    # repository   → GitHub</code></pre>
<p>Staging exists so you can commit <i>some</i> changes and not others, keeping each commit about one thing. <code>-A</code> means all changes.</p>

<h3>A commit</h3>
<p>A snapshot, a message, an author, a timestamp, and a link to the commit before it. That chain is the history. Each gets a hash like <code>2fda9e7</code> — its permanent name. The live site reports the one it was built from at <code>/health</code>.</p>
<p>The habit here: the first line says what the commit does ("Suggest RPE from the API instead of the page"), the body says <b>why</b>. The code already shows what changed.</p>
<pre><code>git status              # what's changed, what's staged
git log --oneline -3    # last three commits
git diff                # what changed, line by line</code></pre>
<div class="note"><b>"Your branch is ahead of origin/main by 1 commit"</b> means you committed but didn't push. A commit is local until you push, so GitHub and Render know nothing about it.</div>

<h3>Branches and pull requests</h3>
<p>A <b>branch</b> is a separate line of commits, so half-finished work never touches <code>main</code>. A <b>pull request</b> asks for a branch to be merged, and shows the difference and the check results in one place.</p>
<p><code>main</code> is <b>protected</b>: nothing gets in without a pull request and seven passing checks. That matters because whatever is on <code>main</code> goes live.</p>

<div class="file">.gitignore — part of it</div>
<pre><code># Secrets - never commit
backend/.env

# Frontend
frontend/node_modules/
frontend/dist/

# Python
__pycache__/
*.pyc
backend/venv/</code></pre>
<ul>
<li><b>Never commit secrets.</b> <code>.env</code> holds real keys and the repo is public. If one ever slips in, deleting it isn't enough, because it stays in the history: replace the key.</li>
<li><b>Never commit generated things.</b> <code>venv/</code>, <code>node_modules/</code> and <code>dist/</code> can all be rebuilt.</li>
</ul>
<p>The mirror of this is that the <b>recipe</b> must be committed: <code>requirements.txt</code> and <code>package-lock.json</code> list the exact versions that let anyone rebuild the rest.</p>

<h3>Things that bit you</h3>
<p><b>"LF will be replaced by CRLF"</b> — Windows ends lines with two characters, Linux with one. Git converts between them. A warning, not an error.</p>
<p><b>"Deletion of directory .git/objects/06 failed"</b> — OneDrive holds files open while syncing, so git can't delete its own temporary files. The real fix is keeping repos outside OneDrive; GitHub is already your backup.</p>
<p><b>Application Control blocking pip.exe</b> — run <code>python -m pip</code> instead, which runs the module inside the already-allowed <code>python.exe</code>.</p>

<h3>The chain to keep in your head</h3>
<pre><code>editor → local server   (instant, on save)
       → branch on GitHub (git push)
       → pull request     (seven checks, about 2 minutes)
       → main             (merge)
       → Render           (checks again, then deploy)</code></pre>`,
  qs:[
   ["Difference between git and GitHub?","Git is the program recording snapshots on your machine. GitHub is a website hosting a copy so others, and the checks, can see it."],
   ["Why does staging exist?","So you can commit some changes and not others, keeping each commit focused on one thing."],
   ["Why is venv/ ignored but requirements.txt committed?","venv is generated and huge; requirements.txt is the recipe to rebuild it. Commit recipes, not outputs."],
   ["You pushed a branch but the live site is unchanged. Why?","Only main is deployed. The branch has to pass its checks and be merged first."],
   ["You committed a key by mistake and deleted it in the next commit. Safe?","No. It's still in the history, and the repo is public. Replace the key."]
  ]
},
{
  n:13, title:"Continuous integration", sub:"ci.yml — seven checks and a deploy",
  body:`
<h3>What CI means</h3>
<p>On every pull request, fresh machines check out your code and run your checks. Fail and you get a red X before the code reaches anyone.</p>
<p>The point isn't that you couldn't run the tests yourself — it's that <b>you can't forget</b>, and it runs on a clean machine, so "works on my laptop" stops being a defence.</p>

<h3>Vocabulary</h3>
<table><tr><th>Word</th><th>Means</th></tr>
<tr><td>workflow</td><td>one YAML file describing what to run</td></tr>
<tr><td>trigger</td><td>what starts it</td></tr>
<tr><td>job</td><td>an independent task on its own fresh machine</td></tr>
<tr><td>step</td><td>one command inside a job</td></tr>
<tr><td>action</td><td>a reusable step someone published</td></tr>
<tr><td>runner</td><td>the throwaway machine it runs on</td></tr></table>

<div class="file">.github/workflows/ci.yml — trigger</div>
<pre><code>on:
  push:
    branches: [main]
  pull_request:
  workflow_dispatch:

concurrency:
  group: \${{ github.workflow }}-\${{ github.ref }}
  cancel-in-progress: true</code></pre>
<p><code>concurrency</code> cancels a run when you push again to the same branch — no point testing code that's already been replaced.</p>

<div class="file">.github/workflows/ci.yml — a job</div>
<pre><code>name: Tests (SQLite)
runs-on: ubuntu-latest
timeout-minutes: 15
steps:
  - uses: actions/checkout@v4
  - uses: actions/setup-python@v5
    with:
      python-version: "3.11"
      cache: pip
  - name: Install dependencies
    working-directory: backend
    run: pip install -r requirements-dev.txt
  - name: Run test suite with coverage
    working-directory: backend
    run: pytest -q --cov=app --cov-report=term-missing --cov-fail-under=75</code></pre>
<ul>
<li><code>uses:</code> runs a published action; <code>run:</code> runs a shell command.</li>
<li><b>checkout is always first</b> — the runner starts empty and doesn't have your code until you ask for it.</li>
<li><code>cache: pip</code> reuses downloaded packages between runs.</li>
<li><code>--cov-fail-under=75</code> fails the job if tests run less than 75% of the code. The real figure is about 91%.</li>
</ul>

<h3>The seven checks</h3>
<table><tr><th>Job</th><th>Catches</th></tr>
<tr><td>Lint</td><td>unused imports, undefined names</td></tr>
<tr><td>Security scan</td><td>committed keys, insecure code patterns, known-bad dependencies</td></tr>
<tr><td>Tests (SQLite)</td><td>logic bugs, and that the app works without Redis</td></tr>
<tr><td>Tests (PostgreSQL)</td><td>bugs SQLite hides, races, the Redis features</td></tr>
<tr><td>Migrations apply cleanly</td><td>a model changed without a migration, or one that can't be undone</td></tr>
<tr><td>Frontend checks</td><td>type errors, lint, broken screens, failed builds</td></tr>
<tr><td>Docker image builds</td><td>a container that doesn't start, runs as root, or serves a blank page</td></tr></table>
<p>All seven start <b>at the same time</b> on separate machines, so the whole run takes about 2 minutes.</p>

<div class="file">.github/workflows/ci.yml — a real database for the tests</div>
<pre><code>services:
  postgres:
    image: postgres:16
    env:
      POSTGRES_USER: postgres
      POSTGRES_PASSWORD: postgres
      POSTGRES_DB: endurancehub_test
    ports: ["5432:5432"]
    options: &gt;-
      --health-cmd pg_isready
      --health-interval 10s
      --health-timeout 5s
      --health-retries 5</code></pre>
<p>A PostgreSQL container started alongside the job. The <b>health options make the job wait</b> until it accepts connections. Without them the tests would sometimes start too early and fail at random, the worst kind of failure.</p>

<div class="file">.github/workflows/ci.yml — does the container actually start?</div>
<pre><code>- name: Container starts and serves /health
  run: |
    docker run -d --name eh -p 8000:8000 \\
      -e DATABASE_URL=sqlite:///./ci.db \\
      -e SECRET_KEY=ci-secret \\
      -e WEB_CONCURRENCY=1 \\
      endurancehub:ci
    for i in $(seq 1 30); do
      if curl -fs http://localhost:8000/health; then echo " - healthy"; break; fi
      sleep 2
      if [ "$i" = "30" ]; then echo "never became healthy"; docker logs eh; exit 1; fi
    done</code></pre>
<p>Building isn't enough — an image can build and still fail to start. This runs it and asks <code>/health</code> up to 30 times, printing the container's logs if it never answers. Later steps check that the page's script really loads, because the page alone is an empty shell.</p>

<h3>Then, and only then, deploy</h3>
<div class="file">.github/workflows/ci.yml — the eighth job</div>
<pre><code>needs: [lint, security, test, test-postgres, migrations, frontend, docker]
if: github.ref == 'refs/heads/main' &amp;&amp; github.event_name == 'push'</code></pre>
<p><code>needs</code> lists all seven, so a red check means no deploy. Afterwards it asks the live site's <code>/ready</code> until it reports a working database. Deploying isn't the same as working: one version built perfectly and then couldn't start, because of a setting Neon refuses.</p>

<h3>Pin your tools</h3>
<p>A new version of ruff once turned a green build red with no change to the code. Versions are now written down exactly, and a bot called <b>Dependabot</b> proposes upgrades as pull requests for the checks to judge. One security scanner is pinned to an exact commit, because its version tags were once hijacked to serve malware.</p>

<h3>The other workflows</h3>
<table><tr><th>File</th><th>When</th></tr>
<tr><td>backup.yml</td><td>every night: saves the database and tests the restore (part 20)</td></tr>
<tr><td>load-test.yml</td><td>on demand: many people opening the dashboard at once (part 20)</td></tr></table>`,
  qs:[
   ["Why run the tests on both SQLite and PostgreSQL?","SQLite is quick and needs no setup, but behaves differently. Production is PostgreSQL, so its own bugs would otherwise surface only after deploying."],
   ["Why does every job begin with checkout?","Each job gets a fresh, empty machine. It has no idea what your repo is until checkout copies it there."],
   ["What do the health-cmd options on the postgres service do?","Make the job wait until the database accepts connections. Without them tests start too early and fail at random."],
   ["Why isn't 'docker build succeeded' enough?","An image can build and still crash on startup. The job runs it and polls /health before passing."],
   ["What stops a failing change reaching the live site?","Two things. main only accepts pull requests whose seven checks pass, and the deploy job runs only after all seven pass again on main."]
  ]
},
{
  n:14, title:"Docker, deployment and migrations", sub:"Dockerfile · render.yaml · Alembic",
  body:`
<h3>The problem containers solve</h3>
<p>Your app needs Python 3.11, specific libraries, and a particular layout. A server has none of that. A <b>container</b> packages the system, runtime, dependencies and your code into one image that runs the same anywhere.</p>

<div class="file">Dockerfile — stage one, the frontend</div>
<pre><code>FROM node:24.24.0-slim AS frontend
WORKDIR /frontend
COPY frontend/package.json frontend/package-lock.json frontend/.npmrc ./
RUN npm ci
COPY frontend/ ./
RUN npm run build</code></pre>
<div class="file">Dockerfile — stage two, what ships</div>
<pre><code>FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \\
    PYTHONUNBUFFERED=1 \\
    PIP_NO_CACHE_DIR=1

WORKDIR /app

COPY backend/requirements.txt backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt

COPY backend/ backend/
COPY --from=frontend /frontend/dist frontend/dist

RUN useradd --create-home --uid 10001 app \\
    &amp;&amp; chown -R app:app /app
USER app
...
WORKDIR /app/backend
EXPOSE 8000
...
CMD ["sh", "-c", "gunicorn app.main:app \\
--worker-class uvicorn.workers.UvicornWorker \\
--workers \${WEB_CONCURRENCY:-2} \\
--bind 0.0.0.0:\${PORT:-8000} \\
--timeout 60 \\
--graceful-timeout 30 \\
--keep-alive 5 \\
--max-requests 2000 \\
--max-requests-jitter 200 \\
--access-logfile -"]</code></pre>
<table><tr><th>Line</th><th>Why</th></tr>
<tr><td>two FROMs</td><td>Node builds the frontend, then only the finished files are copied over. Node itself never ships</td></tr>
<tr><td>npm ci</td><td>installs exactly what the lockfile says</td></tr>
<tr><td>PYTHONUNBUFFERED</td><td>print immediately, so logs appear live</td></tr>
<tr><td>COPY requirements first</td><td>layer caching — see below</td></tr>
<tr><td>USER app</td><td>if someone breaks in, they aren't the administrator</td></tr>
<tr><td>--workers</td><td>two processes, so one slow request can't block everybody</td></tr>
<tr><td>--max-requests</td><td>each worker retires after about 2,000 requests, which clears slow memory leaks</td></tr>
<tr><td>0.0.0.0</td><td>listen on all interfaces; localhost would be unreachable from outside</td></tr>
<tr><td>\${PORT:-8000}</td><td>the host assigns a port at runtime</td></tr></table>
<div class="note"><b>Layer caching.</b> Each line creates a layer, and Docker reuses layers whose inputs haven't changed. Installing <i>before</i> copying your code means editing a Python file doesn't reinstall FastAPI.</div>
<p><code>.dockerignore</code> keeps things out of the image: <code>venv</code>, <code>node_modules</code> and, critically, <code>.env</code>. A secret baked into an image travels wherever the image goes.</p>

<div class="file">render.yaml — infrastructure as code</div>
<pre><code>- type: web
  name: endurancehub
  runtime: docker
  plan: free
  healthCheckPath: /health
  autoDeploy: false
  envVars:
    - key: SECRET_KEY
      generateValue: true
    - key: ENVIRONMENT
      value: production
    ...
    - key: DATABASE_URL
      sync: false
    ...
    - key: WEB_CONCURRENCY
      value: "2"</code></pre>
<table><tr><th>Setting</th><th>Meaning</th></tr>
<tr><td>generateValue: true</td><td>Render invents a random secret — production never uses the development one</td></tr>
<tr><td>sync: false</td><td>"this variable exists, ask me in the dashboard" — secrets stay out of the repo</td></tr>
<tr><td>healthCheckPath</td><td>traffic only switches once /health answers</td></tr>
<tr><td>autoDeploy: false</td><td>a push alone doesn't deploy; the CI workflow does, after the checks</td></tr></table>
<p>The server is described in a file in the repo, versioned alongside the app, rather than clicked together in a dashboard nobody can reproduce.</p>

<h3>What happens when you merge</h3>
<pre><code>merge to main
  → CI runs the seven checks
  → all green? the deploy job calls Render
  → Render builds the image and starts a container
  → polls /health
  → healthy?     switch traffic to it
  → not healthy? keep the old one running</code></pre>
<p>A build that can't start never becomes the live site.</p>
<div class="note">On the free plan the server sleeps when nobody visits, so the first request after a quiet spell takes about 50 seconds. That's the plan, not a bug.</div>

<h3>Changing the database safely</h3>
<p>Models describe the tables you <i>want</i>. The real database has the tables you <i>had</i>. A <b>migration</b> is a small script that gets from one to the other, and <b>Alembic</b> runs them in order.</p>
<div class="file">backend/alembic/versions/0005_imports.py</div>
<pre><code>revision: str = "0005"
down_revision: Union[str, None] = "0004"
...
def upgrade() -&gt; None:
    op.add_column("activities", sa.Column("source", sa.String(), nullable=True))
    op.add_column("activities", sa.Column("external_id", sa.String(), nullable=True))
    op.create_index(
        "uq_activities_user_source_external",
        "activities",
        ["user_id", "source", "external_id"],
        unique=True,
    )
...
def downgrade() -&gt; None:
    ...
    op.drop_column("activities", "source")</code></pre>
<p><code>down_revision</code> links each one to the one before, like commits. The database keeps its current number in a table called <code>alembic_version</code>, so Alembic knows which are left to run. <code>downgrade</code> is the way back.</p>
<pre><code>alembic upgrade head     # apply what's missing
alembic check            # do models and migrations agree?</code></pre>
<p>The app migrates itself at startup. Two workers start together, so a <b>lock</b> in PostgreSQL makes them take turns.</p>
<div class="note"><b>The bug behind the rule "Alembic alone owns the schema".</b> An older helper also created missing tables at startup. It once made a table before the migration for it ran, so the migration failed with "already exists", on every boot, and everything after it was blocked. Logins broke when the code needed a later column. The helper is gone, failures are logged loudly, and <code>/ready</code> now reads every column.</div>

<div class="file">backend/app/env_loader.py</div>
<pre><code>for line in env_file.read_text().splitlines():
    line = line.strip()
    if not line or line.startswith("#") or "=" not in line:
        continue
    key, _, value = line.partition("=")
    os.environ.setdefault(key.strip(), value.strip())</code></pre>
<p><code>setdefault</code>, not assignment — so a real environment variable always beats the file. That's why the same code uses your local database on your laptop and Neon in production, and why the tests can force their own.</p>`,
  qs:[
   ["Why copy requirements.txt before your code?","Layer caching. Dependencies rarely change, code changes constantly — this way editing a Python file doesn't reinstall every library."],
   ["Why does the Dockerfile have two FROM lines?","The first image has Node and builds the frontend. The second copies only the result, so Node and its packages never ship."],
   ["Why 0.0.0.0 instead of localhost inside a container?","localhost means the container itself, so nothing outside could reach it. 0.0.0.0 listens on all interfaces."],
   ["Why must only one thing be allowed to change the schema?","Two will disagree. A helper once created a table before its migration ran, and the migration then failed on every boot."],
   ["You add a column to a model. What else do you need?","A migration. Without one the code asks for a column the real database doesn't have. alembic check catches it."],
   ["What does sync: false mean in render.yaml?","The variable is declared but its value is entered in the dashboard, so secrets never live in the repository."]
  ]
},
{
  n:15, title:"How the code is layered", sub:"domain · repositories · unit of work · events",
  body:`
<p>Early on, each endpoint did everything: read the request, ran SQL, applied the rules, cleared the cache. It worked, until one rule was needed in two places. Now the backend has layers, and each knows as little as possible.</p>
<table><tr><th>Layer</th><th>Folder</th><th>Knows about</th></tr>
<tr><td>Endpoints</td><td><code>api/</code></td><td>HTTP: paths, status codes, headers</td></tr>
<tr><td>Services</td><td><code>services/</code></td><td>what to do, in which order</td></tr>
<tr><td>Domain</td><td><code>domain/</code></td><td>training itself: sports, pace, load, streaks</td></tr>
<tr><td>Repositories</td><td><code>repositories/</code></td><td>SQL for activities and imports</td></tr></table>
<div class="note">The <b>domain</b> folder imports no FastAPI and no SQLAlchemy. It's plain Python: numbers in, answers out. That's why its tests need no database and run in moments.</div>

<h3>Following one save</h3>
<pre><code>POST /activities
 → api/activities.py            read the request, check the rate limit
   → activity_service           log_session(...)
     → uow.activities.add(...)  repository: INSERT
     → uow.record(event)        "a session was logged", held back
     → uow.commit()             save, then announce
       → observers              forget the cache, count it
 ← 201 Created</code></pre>

<h3>The repository — SQL in one place</h3>
<p>Services say <code>uow.activities.totals(user_id)</code>. They never see a query. Two gains: every query about activities is in one file, and a test can swap in a version that keeps its rows in a dictionary.</p>

<h3>The unit of work — save once, together</h3>
<div class="file">backend/app/unit_of_work.py</div>
<pre><code>class SqlUnitOfWork:
    ...
    def record(self, event: ActivityEvent) -&gt; None:
        self._events.append(event)

    def commit(self) -&gt; None:
        # Announced only once it is true. An observer told earlier could
        # refill the cache from a database that had not changed yet.
        self._db.commit()
        events, self._events = self._events, []
        for event in events:
            self._bus.publish(event)</code></pre>
<p>One request's changes are committed <b>once</b>. Events recorded along the way are held back until the commit has worked.</p>
<p>The order is the point. Announce first, and the cache might be refilled from a database that hasn't changed yet. The dashboard would then show old numbers right after you saved.</p>

<h3>Events and observers — who cares?</h3>
<div class="file">backend/app/services/observers.py</div>
<pre><code>def forget_cached_analytics(event: ActivityEvent) -&gt; None:
    cache.new_generation(f"analytics:{event.user_id}")


def count_event(event: ActivityEvent) -&gt; None:
    metrics.count_event(type(event).__name__)


for _observer in (forget_cached_analytics, count_event):
    bus.subscribe(_observer, ActivityLogged, ActivityUpdated, ActivityDeleted)</code></pre>
<p>The code that saves a session doesn't know a cache exists. It announces a fact, and whoever cares has subscribed. Want a "new personal best" email one day? Add an observer, and don't touch the saving code.</p>
<div class="file">backend/app/domain/events.py — when an observer fails</div>
<pre><code>def publish(self, event: ActivityEvent) -&gt; None:
    for observer in self._observers[type(event)]:
        try:
            observer(event)
        except Exception:
            # The session is already saved. Failing the request now would
            # tell the user it was not, and they would log it again.
            log.exception("observer failed", extra={"event": type(event).__name__})</code></pre>
<p>A failing observer is logged, not raised. The session is already saved, and an error now would make you log it twice.</p>

<h3>Protocols — a shape, not a parent</h3>
<div class="file">backend/app/services/security.py</div>
<pre><code>class PasswordHasher(Protocol):
    def hash(self, password: str) -&gt; str: ...

    def verify(self, password: str, password_hash: str) -&gt; bool: ...</code></pre>
<p>A <b>Protocol</b> describes what something can do. Any class with those methods counts, without inheriting anything. It appears wherever a part might be swapped: password hashing, tokens, email, file formats, metrics.</p>

<h3>The names, for an interview</h3>
<table><tr><th>Pattern</th><th>Here</th></tr>
<tr><td>Repository</td><td>SqlActivityRepository</td></tr>
<tr><td>Unit of Work</td><td>SqlUnitOfWork</td></tr>
<tr><td>Observer</td><td>the event bus</td></tr>
<tr><td>Strategy</td><td>hashers, email senders, RPE estimators</td></tr>
<tr><td>Adapter</td><td>the GPX and FIT readers</td></tr>
<tr><td>State machine</td><td>the life of an account</td></tr></table>
<p>Layers cost something too: more files, and more jumping between them. Login and registration still use the database session directly, because splitting them up wouldn't buy anything yet. Saying where you <i>stopped</i> is a better answer than listing patterns.</p>`,
  qs:[
   ["Why does the domain folder import no database code?","So the training rules can be read, tested and reused on their own. Its tests are plain function calls."],
   ["Why are events published after the commit?","An observer told earlier could refill the cache from a database that hadn't changed yet, or announce something that then failed to save."],
   ["What does the saving code know about the cache?","Nothing. It announces that a session was logged. An observer, subscribed elsewhere, clears the cache."],
   ["Why does an observer's failure not fail the request?","The session is already saved. An error would tell the user it wasn't, and they'd log it again."],
   ["What is a Protocol?","A description of what an object can do. Any class with those methods fits, with no inheritance needed."]
  ]
},
{
  n:16, title:"Redis, caching and rate limits", sub:"cache.py · rate_limit.py",
  body:`
<p><b>Redis</b> is a database that lives in memory. Very fast, and it may forget everything when it restarts. So it only holds things the app can afford to lose.</p>
<table><tr><th>Used for</th><th>If Redis is gone</th></tr>
<tr><td>remembering dashboard answers for 60 seconds</td><td>they're computed every time</td></tr>
<tr><td>counting attempts, for rate limits</td><td>each worker counts for itself</td></tr>
<tr><td>access tokens that were logged out</td><td>they last until they expire, 30 minutes at most</td></tr>
<tr><td>answers to retried saves</td><td>a retry could save twice</td></tr></table>

<h3>Optional means optional</h3>
<div class="file">backend/app/services/cache.py — cache_get</div>
<pre><code>def cache_get(key: str) -&gt; Optional[Any]:
    client = get_client()
    if client is None:
        return None
    try:
        raw = client.get(key)
        return json.loads(raw) if raw else None
    except Exception as exc:  # noqa: BLE001
        log.warning("cache read failed for %s: %s", key, exc)
        _drop_client()
        return None</code></pre>
<p>Every function here returns something harmless on failure and <b>never raises</b>. A helper must not be able to take down the thing it helps.</p>
<p>After a failure the app stops trying for 30 seconds. Otherwise every request would wait two seconds for a dead Redis, and "the cache is down" would become "the site is down". That pause is called a <b>circuit breaker</b>.</p>
<div class="note">This was tested by reality. The Redis account the site once used had been deleted, and nobody noticed, because the site kept working.</div>

<h3>Caching an answer</h3>
<div class="file">backend/app/api/analytics.py — _cached</div>
<pre><code>generation = cache.generation(f"analytics:{user.id}")
if generation is None:
    return compute()
suffix = ":".join(f"{k}={v}" for k, v in sorted(params.items()))
key = f"analytics:{user.id}:{generation}:{name}" + (f":{suffix}" if suffix else "")

hit = cache.cache_get(key)
if hit is not None:
    return hit

value = compute()
cache.cache_set(key, value, settings.analytics_cache_seconds)
return value</code></pre>
<ul>
<li><b>The user's id is in the key.</b> Showing one athlete another's data is the worst bug a cache can cause.</li>
<li><b>So is today's date</b>, for anything that depends on it. Otherwise yesterday's streak is served after midnight.</li>
</ul>

<h3>The hard part: forgetting</h3>
<p>You log a run. Every remembered answer about you is now wrong. The obvious way is to find and delete them, but that has a hole:</p>
<pre><code>request A   reads the database (old numbers)
request B   saves your run, deletes the cache
request A   stores the old numbers in the cache   ← wrong for a minute</code></pre>
<p>So nothing is deleted. Each user has a <b>generation</b>, a random name that's part of every key. Saving a session changes the name.</p>
<div class="file">backend/app/services/cache.py — new_generation</div>
<pre><code>def new_generation(group: str) -&gt; None:
    """Makes every key stored under this group's current name unreachable."""
    client = get_client()
    if client is None:
        return
    try:
        client.set(f"gen:{group}", uuid.uuid4().hex[:12], ex=GENERATION_SECONDS)</code></pre>
<p>Request A stored its answer under the old name. Nobody will ever ask for that name again, and it expires by itself.</p>

<h3>Rate limits</h3>
<div class="file">backend/app/services/rate_limit.py</div>
<pre><code>LIMITS = {
    "login": Limit(10, 300),         # bcrypt is costly; 10 tries per 5 min
    "register": Limit(5, 3600),      # account creation is rarely bulk
    "otp_verify": Limit(10, 600),    # the OTP row has its own attempt cap
    "otp_resend": Limit(5, 3600),    # sending mail costs money
    "password_reset": Limit(5, 3600),
    "write": Limit(120, 60),         # ordinary authenticated writes
    "import": Limit(30, 300),        # up to 10 MB each, held in memory
}</code></pre>
<p>Ten logins in 300 seconds, and so on. Checking a password is slow on purpose, so without a limit an attacker gets endless guesses <i>and</i> a cheap way to keep your server busy.</p>
<p>Counting is per address, and then per account with three times the allowance. The second one catches many machines attacking one person. Over the limit you get a 429 that says how long to wait.</p>
<div class="file">backend/app/services/rate_limit.py — whose address?</div>
<pre><code>if settings.behind_render:
    address = request.headers.get("cf-connecting-ip", "").strip()
    if address:
        return address
return request.client.host if request.client else "unknown"</code></pre>
<p>The well-known <code>X-Forwarded-For</code> header can be filled in by the caller. Trusting it let anyone pretend to be a new visitor on every attempt. This header is overwritten by the network in front of Render, so the caller can't choose it.</p>

<h3>Was the cache worth it?</h3>
<p>Measured on one machine: about 15% more dashboards per second when overloaded, and only milliseconds otherwise. Modest, because the queries were already fast. "I added a cache" is a claim. A number, even a small one, is evidence.</p>`,
  qs:[
   ["What happens to the site if Redis disappears?","It keeps working. Answers are computed each time, limits are counted per worker, and a logged-out access token lasts up to 30 minutes."],
   ["Why is the user id part of every cache key?","So one athlete's answer can never be served to another."],
   ["Why change a generation name instead of deleting keys?","A request that read the database before your save could store its old answer just after the delete. With a new name, that old answer is never looked up."],
   ["Why stop trying Redis for 30 seconds after a failure?","Otherwise every request waits for the timeout, and a broken helper makes the whole site slow."],
   ["Why not trust X-Forwarded-For?","The caller can write anything in it, so each attempt could claim a new address and slip past the limit."]
  ]
},
{
  n:17, title:"Importing a workout", sub:"importers/ · import_service.py",
  body:`
<p>Watches and apps export workouts as files. You upload one, and it becomes a session.</p>
<table><tr><th>Format</th><th>What it is</th><th>How it's read</th></tr>
<tr><td>GPX</td><td>text: thousands of points with a place and a time</td><td>add up the distances between points</td></tr>
<tr><td>FIT</td><td>binary, from Garmin and others</td><td>find the summary the watch wrote</td></tr></table>

<h3>Two formats, one shape</h3>
<div class="file">backend/app/importers/base.py</div>
<pre><code>class ImportedSession:
    started_at: datetime
    duration_min: float
    distance_km: float
    avg_hr: Optional[int] = None
    # None when the file does not say.
    activity_type: Optional[str] = None</code></pre>
<div class="file">backend/app/importers/__init__.py — choosing the reader</div>
<pre><code>IMPORTERS: Tuple[ActivityImporter, ...] = (FitImporter(), GpxImporter())


def importer_for(data: bytes) -&gt; ActivityImporter:
    # Chosen by content. A file name is whatever someone renamed it to.
    for importer in IMPORTERS:
        if importer.accepts(data):
            return importer
    raise UnreadableFile("This is not a GPX or FIT file")</code></pre>
<p>Each reader turns its own format into the same <code>ImportedSession</code>, so nothing after this point knows which file it was. That's an <b>adapter</b>. The reader is chosen by the file's <b>content</b>, because a name is whatever somebody renamed it to.</p>

<h3>Adding up a GPX track</h3>
<p>The distance between two points uses the <b>haversine</b> formula, which measures along the curve of the Earth. Pauses need care:</p>
<div class="file">backend/app/importers/gpx.py</div>
<pre><code>if seconds &lt; PAUSE_SECONDS or km / seconds * 3600 &gt;= PAUSE_BELOW_KMH:
    self.seconds += seconds</code></pre>
<p>Standing still for over 30 seconds is a pause and doesn't count. But a tunnel also leaves a gap, and those minutes were ridden. So a long gap still counts if you covered ground in it.</p>
<p>The file is read as a stream, adding as it goes, so a ten-hour ride never has to fit in memory as a whole.</p>

<h3>A stranger's file is not to be trusted</h3>
<ul>
<li>Uploads over 10 MB are refused, and only logged-in users can send one.</li>
<li>XML has a feature that lets a tiny file expand into gigabytes. It needs a DOCTYPE, which GPX files don't use, so any file with one is refused.</li>
<li>FIT files carry a checksum. If it doesn't match, the file is damaged.</li>
<li>The result goes through the <b>same checks</b> as a session typed by hand.</li>
</ul>

<h3>Answer now, work later</h3>
<div class="file">backend/app/api/imports.py</div>
<pre><code>job = import_service.open_job(uow, user_id)
background.add_task(
    import_service.run_job, _own_uow, lambda own: own.user(user_id),
    job["id"], user_id, data, zone, sport,
)
return job</code></pre>
<p>Reading a big file takes a moment, so the upload is answered at once with <b>202 Accepted</b> and a job number. The work runs after the reply. The browser asks "is job 12 done?" every 0.7 seconds until it is.</p>
<div class="note">A bigger system would use a <b>queue</b> and a separate worker, so work survives a restart. That's a second service to pay for and watch. Here a restart loses only the file in hand: after five minutes the job is reported as interrupted, and sending the file again is safe. A trade made on purpose.</div>

<h3>Why sending it twice is safe</h3>
<div class="file">backend/app/services/import_service.py</div>
<pre><code>def _external_id(started_at: datetime) -&gt; str:
    # The start, not a hash of the file: the same run exported twice, or once
    # as GPX and once as FIT, differs in bytes but began at the same second.
    return started_at.replace(microsecond=0).isoformat()</code></pre>
<p>A session is recognised by the second it <b>began</b>. The same run exported as GPX and as FIT has different bytes but the same start, so it counts once. The database's unique index has the final say, even if two uploads arrive together.</p>
<p>And it's <b>all or nothing</b>. A triathlon file holds several sessions. If the last is bad, none is saved, so trying again never leaves half a race behind.</p>

<h3>What isn't kept</h3>
<p>The file itself is never stored. It contains your home address, as the point where every run starts.</p>`,
  qs:[
   ["Why choose the reader by content rather than file name?","A name can be changed to anything. The first bytes show what the file really is."],
   ["What does 202 mean?","Accepted: the request is fine and the work is still going on. The reply includes a job number to ask about."],
   ["How is the same run recognised in two formats?","By its start time, to the second. The bytes differ, the start doesn't."],
   ["Why refuse a GPX file that has a DOCTYPE?","It's what XML attacks need, such as a small file that expands into gigabytes. GPX files don't use one."],
   ["Why not use a job queue?","It needs another service to pay for and watch. Losing one import on a restart is acceptable, because sending the file again can't create a duplicate."]
  ]
},
{
  n:18, title:"Predicting race times", sub:"domain/pacing.py · Riegel's formula",
  body:`
<p>You ran 5 km in 25 minutes. What could you do over 10? Not 50 minutes, because nobody holds the same pace for twice as long.</p>

<h3>Riegel's formula</h3>
<pre><code>time₂ = time₁ × (distance₂ / distance₁) ^ 1.06

25 × (10 / 5) ^ 1.06  =  52.1 minutes</code></pre>
<p>Peter Riegel published it in 1981 after comparing race results. The <code>1.06</code> is the whole idea: at exactly 1 you'd never tire. The extra 0.06 is fatigue.</p>

<div class="file">backend/app/domain/pacing.py — one effort, one race</div>
<pre><code>def _race_minutes(effort: Effort, race_km: float) -&gt; float:
    if effort.distance_km &gt;= race_km:
        # Longer than the race: the pace was held at least that far. Riegel
        # would promise a speed-up nobody has shown.
        return effort.pace * race_km
    return effort.duration_min * (race_km / effort.distance_km) ** RIEGEL_TIME_EXPONENT</code></pre>
<p>Two cases. If you've already run <b>further</b> than the race, the app promises only the pace you held. Riegel would predict you'd be faster over the shorter distance, which you probably would, but nobody has seen you do it.</p>

<div class="file">backend/app/domain/pacing.py — race_predictions</div>
<pre><code>RACES: Tuple[Tuple[str, float], ...] = (
    ("5K", 5.0), ("10K", 10.0), ("Half marathon", 21.0975), ("Marathon", 42.195),
)
MAX_STRETCH = 4.5
MIN_RACE_EFFORT_KM = 1.5
...
def race_predictions(efforts: Iterable[Effort]) -&gt; List[dict]:
    """Expected running times, from the most promising recent run for each."""
    runs = [e for e in efforts if e.sport == "run" and e.distance_km &gt;= MIN_RACE_EFFORT_KM]
    out = []
    for name, km in RACES:
        usable = [e for e in runs if e.distance_km * MAX_STRETCH &gt;= km]
        best: Optional[Effort] = min(usable, key=lambda e: _race_minutes(e, km), default=None)
        minutes = _race_minutes(best, km) if best else None
        out.append({
            "race": name,
            "distance_km": km,
            "predicted_min": round(minutes, 1) if minutes else None,
            "pace_min_per_km": round(minutes / km, 2) if minutes else None,
            "based_on": best.as_basis() if best else None,
        })
    return out</code></pre>

<h3>Which run does it use?</h3>
<p>For each race it tries every run of the last 90 days and keeps the most promising. An easy jog predicts a slow time, so it loses to your harder efforts without anyone marking it as easy.</p>

<h3>Knowing when to say nothing</h3>
<p>A fast 3 km says little about a marathon. So a run only predicts races up to <b>4.5 times</b> its length:</p>
<table><tr><th>Longest recent run</th><th>Predicts up to</th></tr>
<tr><td>2 km</td><td>5K</td></tr>
<tr><td>3 km</td><td>10K</td></tr>
<tr><td>5 km</td><td>half marathon</td></tr>
<tr><td>10 km</td><td>marathon</td></tr></table>
<p>Otherwise the answer is <code>None</code>, and the screen shows a dash instead of a guess. With no prediction at all, the section stays hidden. The API also names the run behind each one (<code>based_on</code>).</p>
<div class="note">It's an estimate, and it can't know about hills, heat or whether you've trained for the distance. A marathon predicted from a 10 km run is usually optimistic.</div>

<h3>The same law, twice</h3>
<p>Threshold pace (part 9) uses the same formula rearranged for pace instead of time. That's why one exponent is 1.06 and the other 0.06.</p>`,
  qs:[
   ["Why isn't a 10K simply twice your 5K time?","You can't hold the same pace for twice as long. Riegel's exponent of 1.06 adds the cost of fatigue."],
   ["You ran 12 km. How is your 10K predicted?","At the pace you held over those 12 km. The app doesn't promise a speed-up you haven't shown."],
   ["Why does an easy jog not spoil the prediction?","Each race uses the run that predicts the fastest time, so slower ones simply lose."],
   ["When does the app give no prediction?","When no run in the last 90 days is long enough. A run only speaks for races up to 4.5 times its length."]
  ]
},
{
  n:19, title:"Forgotten passwords", sub:"password_reset_service.py · auth.py",
  body:`
<p>A reset link is a temporary password. Whoever holds it can take over the account, so this small feature deserves more care than login does.</p>
<pre><code>1. you type your email          POST /forgot-password
2. a link arrives               https://…/?reset=&lt;token>
3. you choose a new password    POST /reset-password
4. every old login ends, and you're logged in here</code></pre>

<h3>Saying nothing useful to a stranger</h3>
<p>The answer is always the same: "If that email has an account, a reset link is on its way." A 404 for unknown addresses would let anyone test which emails are registered.</p>
<div class="file">backend/app/api/auth.py — forgot_password</div>
<pre><code>if user is not None:
    token = issue_reset_token(db, user.email, rate_limit.client_ip(request))
    link = f"{_frontend_base(request)}/?reset={token}"
    background.add_task(send_password_reset_email, user.email, link)
    log.info("password reset requested", extra={"user_id": user.id})

return {"message": "If that email has an account, a reset link is on its way."}</code></pre>
<p>The <b>same words</b> weren't enough. Sending the email first made known addresses answer slower, and a stopwatch could tell. Now the email goes out after the reply.</p>

<h3>The token</h3>
<div class="file">backend/app/services/password_reset_service.py — issue_reset_token</div>
<pre><code>token = secrets.token_urlsafe(TOKEN_BYTES)
db.add(PasswordReset(
    email=email,
    token_hash=_hash(token),
    expires_at=utc_in(minutes=RESET_LIFETIME_MINUTES),
    requested_ip=ip,
))
db.commit()
return token</code></pre>
<p>32 random bytes, far beyond guessing. Compare the six-digit code, which is only safe because guesses are counted.</p>
<p>The database stores only a <b>hash</b>, so someone who steals the database can't use the links in it.</p>
<div class="note"><b>Why SHA-256 here and bcrypt for passwords?</b> bcrypt is slow to protect short, guessable, human passwords. This token is long and random, so guessing is already hopeless and slowness would buy nothing.</div>

<h3>Works exactly once</h3>
<div class="file">backend/app/services/password_reset_service.py — consume_reset_token</div>
<pre><code>claimed = (
    db.query(PasswordReset)
    .filter(PasswordReset.id == record.id, PasswordReset.used_at.is_(None))
    .update({PasswordReset.used_at: utcnow()}, synchronize_session=False)
)
db.commit()
return (email, "ok") if claimed else (None, "used")</code></pre>
<p>The same trick as the email code: "mark it used <i>if</i> it's unused" is one step, so two simultaneous requests can't both win. It lasts 30 minutes, and asking for a new link kills the old one.</p>

<h3>Then lock everyone else out</h3>
<div class="file">backend/app/api/auth.py — reset_password</div>
<pre><code>user.password_hash = hash_password(payload.new_password)
end_all_sessions(user)
account_service.advance(user, AccountEvent.RESET_PASSWORD)
db.commit()

log.info("password reset completed", extra={"user_id": user.id})
return create_token_pair(user.email)</code></pre>
<p>People reset passwords because somebody may have got in. So every existing session ends, the intruder's included, in the same commit as the new password.</p>
<p>The link also proves you own the address, so it verifies an account that never entered its code.</p>

<h3>Keeping the token out of sight</h3>
<div class="file">frontend/src/lib/session.ts</div>
<pre><code>export function takeResetToken(): string | null {
  const token = new URLSearchParams(location.search).get("reset");
  if (token) history.replaceState({}, "", location.pathname);
  return token;
}</code></pre>
<p>The page takes the token out of the address bar straight away, so it isn't left in the history or in a link you copy. The server also tells the browser not to pass the address on to other sites.</p>

<h3>Changing it while logged in</h3>
<p>That needs your <b>current</b> password, so someone holding a stolen token can't lock you out. A wrong one gets a 403, not a 401: 401 means "your session is over", and the app would log you out for a typo.</p>`,
  qs:[
   ["Why give the same answer for an unknown email?","Otherwise the page tells anyone which addresses have accounts."],
   ["Why send the email after replying?","Waiting for the mail company made known addresses answer more slowly, which gave away the same secret."],
   ["Why store only a hash of the token?","A token is a working key to the account. If the database leaks, hashes are useless."],
   ["Why not use bcrypt for the token?","bcrypt protects guessable passwords by being slow. A long random token can't be guessed, so slowness adds nothing."],
   ["What happens to other devices after a reset?","They're logged out. Whoever had the old password loses access too."]
  ]
},
{
  n:20, title:"Running it for real", sub:"backups · monitoring · load testing",
  body:`
<p>Writing the app is half of it. The other half is knowing it works while you sleep, and being able to recover when it doesn't.</p>

<h3>Backups</h3>
<p>Every night at 03:17 UTC a GitHub workflow copies the whole database, encrypts the copy, and keeps it for 30 days.</p>
<div class="file">.github/scripts/backup.sh</div>
<pre><code>pg_dump --format=custom --no-owner --no-privileges --file="$dump" "$DATABASE_URL"
# A zero-byte dump is worse than none, because it looks like success.
test -s "$dump"
# On stdin, because arguments are visible in the process list.
printf '%s' "$BACKUP_PASSPHRASE" | gpg --batch --pinentry-mode loopback \\
  --passphrase-fd 0 --symmetric --cipher-algo AES256 "$dump"
rm "$dump"</code></pre>
<ul>
<li><b>Encrypted</b>, because the repository is public and so are its files. Without the passphrase a backup is noise, which also means losing the passphrase loses every backup.</li>
<li><b><code>test -s</code></b> fails if the file is empty. An empty backup is worse than none, because it looks like success.</li>
</ul>
<h4>A backup you haven't restored is a hope</h4>
<div class="file">.github/scripts/restore-test.sh</div>
<pre><code>file=$(ls ./*.dump.gpg)
printf '%s' "$BACKUP_PASSPHRASE" | gpg --batch --quiet --pinentry-mode loopback \\
  --passphrase-fd 0 --decrypt "$file" \\
  | pg_restore --exit-on-error --no-owner --no-privileges --dbname "$RESTORE_URL"
...
(cd "$(dirname "$0")/../../backend" &amp;&amp; DATABASE_URL="$RESTORE_URL" alembic check)</code></pre>
<p>So each night's copy is decrypted and restored into a throwaway database, and then checked: is every table and column there, and do users and activities have rows?</p>
<div class="note">The honest limit: this can lose up to a day of data. Paid databases can rewind to any minute. For this app, a tested daily copy is the right price.</div>

<h3>Seeing what's happening</h3>
<table><tr><th>Tool</th><th>Answers</th></tr>
<tr><td>Logs</td><td>what happened to this request? Each line carries its request id</td></tr>
<tr><td>/health, /ready</td><td>is it alive? can it work?</td></tr>
<tr><td>/metrics</td><td>how many requests, how slow, how many errors?</td></tr>
<tr><td>Sentry (optional)</td><td>what crashed, with the full traceback</td></tr></table>
<p><code>/metrics</code> uses the format of <b>Prometheus</b>, a common monitoring tool. In production it needs a password, and without one it answers 404: how busy and how broken you are is useful to an attacker.</p>

<h3>Averages lie: p95</h3>
<p>If 95 people wait 50 ms and 5 wait ten seconds, the average is about half a second, which describes nobody. The <b>p95</b> is the time that 95% of requests beat. It shows what your unlucky visitors feel.</p>

<h3>The load test</h3>
<p><b>Locust</b> pretends to be many people opening the dashboard. It runs against made-up data on a test machine, never against the live site.</p>
<table><tr><th>Athletes stored</th><th>Cache</th><th>At once</th><th>Median</th><th>p95</th></tr>
<tr><td>200</td><td>off</td><td>20</td><td>32 ms</td><td>74 ms</td></tr>
<tr><td>5,000</td><td>off</td><td>20</td><td>33 ms</td><td>88 ms</td></tr>
<tr><td>5,000</td><td>on</td><td>20</td><td>29 ms</td><td>69 ms</td></tr>
<tr><td>5,000</td><td>off</td><td>200</td><td>4.2 s</td><td>4.6–4.7 s</td></tr>
<tr><td>5,000</td><td>on</td><td>200</td><td>3.0–3.2 s</td><td>3.7–3.9 s</td></tr></table>
<p>What it says:</p>
<ul>
<li><b>More data hardly matters.</b> 25 times the athletes, a few milliseconds.</li>
<li><b>More people at once does.</b> At 200, two workers can't keep up and everyone queues.</li>
<li><b>The limit is Python handling requests</b>, not the database. More workers would help; faster queries wouldn't.</li>
</ul>
<p>It also found the deadlock from part 3, which no ordinary test had: 13.0 s down to 3.2 s at 20 people. That was on a different computer, so don't compare it with this table. Only ever compare two runs on the same machine.</p>
<div class="note">Render's free server is much smaller than the test machine. Expect it to struggle far below 200 people at once.</div>

<h3>When something breaks</h3>
<ol>
<li><b>Roll back first</b>, investigate later. Render can switch back to the previous version in about a minute.</li>
<li><b>Check the database.</b> Rolling back restores the code, not the tables. That's why migrations here only add things: old code can still live with the newer tables.</li>
<li><b>Find the request id</b> in the error, then the same id in the logs.</li>
</ol>
<p>The steps are written down in <code>docs/RUNBOOK.md</code>, because the middle of an outage is a bad time to work them out.</p>

<h3>What's still missing, on purpose</h3>
<ul>
<li><b>No staging site</b>, a second copy to try changes on. The seven checks do most of that job.</li>
<li><b>No minute-by-minute recovery</b>, as above.</li>
<li><b>No automatic scaling.</b> One small server, honestly measured.</li>
</ul>`,
  qs:[
   ["Why restore every backup automatically?","A copy that has never been restored might be broken, and you'd find out on the worst possible day."],
   ["Why encrypt the backups?","The repository is public, so anyone signed in to GitHub can download its files."],
   ["What is p95, and why use it instead of the average?","The time that 95% of requests beat. An average hides the few people who wait very long."],
   ["The dashboard is slow with 200 people at once. Add an index?","No. The database is nearly idle. The time goes into Python handling requests, so more workers would help."],
   ["A deploy broke the site. What first?","Roll back to the previous version. Then look for the cause."]
  ]
}];

/* ---------- render ---------- */
const root = document.getElementById("parts");
const done = JSON.parse(localStorage.getItem("eh-progress") || "[]");

root.innerHTML = PARTS.map(p => `
  <section class="part ${done.includes(p.n) ? "done" : ""}" id="p${p.n}">
    <div class="part-head" data-part="${p.n}">
      <div class="part-num">${done.includes(p.n) ? "✓" : p.n}</div>
      <div class="part-title">${p.title}<small>${p.sub}</small></div>
      <div class="chev">▶</div>
    </div>
    <div class="part-body">
      ${p.body}
      <h3>Test yourself</h3>
      ${p.qs.map(q => `
        <div class="q">
          <div class="qt">${q[0]}</div>
          <div class="qa">${q[1]}</div>
          <div class="tap">tap to reveal</div>
        </div>`).join("")}
      <button class="mark" data-done="${p.n}">
        ${done.includes(p.n) ? "Done ✓" : "Mark as understood"}
      </button>
    </div>
  </section>`).join("");

// One listener for the whole page: the CSP blocks onclick attributes.
root.addEventListener("click", e => {
  const mark = e.target.closest(".mark");
  if (mark) return toggleDone(+mark.dataset.done);
  const head = e.target.closest(".part-head");
  if (head) return togglePart(+head.dataset.part);
  e.target.closest(".q")?.classList.toggle("show");
});

function togglePart(n) {
  const el = document.getElementById("p" + n);
  el.classList.toggle("open");
  if (el.classList.contains("open")) el.scrollIntoView({ behavior: "smooth", block: "start" });
}

function toggleDone(n) {
  const i = done.indexOf(n);
  if (i === -1) done.push(n); else done.splice(i, 1);
  localStorage.setItem("eh-progress", JSON.stringify(done));
  location.reload();
}

function updateBar() {
  const pct = (done.length / PARTS.length) * 100;
  document.getElementById("bar").style.width = pct + "%";
  document.getElementById("bar-lbl").textContent = `${done.length} of ${PARTS.length} parts done`;
}
updateBar();

/* ---------- theme ---------- */
function cycleTheme() {
  const order = ["system", "light", "dark"];
  const now = localStorage.getItem("theme") || "system";
  applyTheme(order[(order.indexOf(now) + 1) % 3]);
}
function applyTheme(mode) {
  localStorage.setItem("theme", mode);
  if (mode === "system") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", mode);
  document.getElementById("theme-btn").textContent =
    mode === "system" ? "Auto" : mode === "light" ? "Light" : "Dark";
}
applyTheme(localStorage.getItem("theme") || "system");
document.getElementById("theme-btn").addEventListener("click", cycleTheme);
