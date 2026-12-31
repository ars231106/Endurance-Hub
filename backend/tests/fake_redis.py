"""The few Redis commands the app uses, in memory.

CI runs a real Redis; this lets the same behaviour be checked on a machine
without one, and lets a test move the clock instead of sleeping.
"""


class FakeRedis:
    def __init__(self):
        self.now = 0.0
        self.data = {}

    def _live(self, key):
        value, expires = self.data.get(key, (None, 0))
        if value is not None and expires <= self.now:
            del self.data[key]
            return None
        return value

    def get(self, key):
        return self._live(key)

    def set(self, key, value, ex=None, nx=False, get=False):
        current = self._live(key)
        if not (nx and current is not None):
            self.data[key] = (str(value), self.now + (ex or float("inf")))
            return current if get else True
        return current if get else None

    def incr(self, key):
        value = int(self._live(key) or 0) + 1
        self.data[key] = (str(value), self.data.get(key, (0, float("inf")))[1])
        return value

    def delete(self, key):
        return self.data.pop(key, None) is not None

    def exists(self, key):
        return int(self._live(key) is not None)

    def flushdb(self):
        self.data.clear()

    def pipeline(self):
        return _Pipeline(self)


class _Pipeline:
    def __init__(self, redis):
        self.redis, self.queued = redis, []

    def __getattr__(self, command):
        return lambda *args, **kwargs: self.queued.append((command, args, kwargs))

    def execute(self):
        return [getattr(self.redis, name)(*a, **kw) for name, a, kw in self.queued]
