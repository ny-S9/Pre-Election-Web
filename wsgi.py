"""WSGI entry point, so CivicVoice runs on any host that supports WSGI
(PythonAnywhere, cPanel/Passenger, gunicorn, uWSGI, Apache mod_wsgi ...).
    gunicorn wsgi:application --threads 8 --timeout 60
"""
import io
import threading
from email.message import Message

import server

server.init_db()
threading.Thread(target=server.news_loop, daemon=True).start()


class _Req(server.Handler):
    def __init__(self, environ):                      # no socket: build the request from the WSGI environ
        self.command = environ["REQUEST_METHOD"]
        qs = environ.get("QUERY_STRING", "")
        self.path = environ.get("PATH_INFO", "/") + ("?" + qs if qs else "")
        self.headers = Message()
        for k, v in environ.items():
            if k.startswith("HTTP_"):
                self.headers[k[5:].replace("_", "-").title()] = v
        if environ.get("CONTENT_LENGTH"):
            self.headers["Content-Length"] = environ["CONTENT_LENGTH"]
        if environ.get("CONTENT_TYPE"):
            self.headers["Content-Type"] = environ["CONTENT_TYPE"]
        self.rfile = environ["wsgi.input"]
        self.wfile = io.BytesIO()
        self.client_address = (environ.get("REMOTE_ADDR", "0.0.0.0"), 0)
        self.status, self.out_headers = 200, []

    def send_response(self, code, message=None):
        self.status = code

    def send_header(self, k, v):
        self.out_headers.append((k, v))

    def end_headers(self):
        pass


def application(environ, start_response):
    r = _Req(environ)
    r.handle_any(r.command)
    start_response("%d OK" % r.status, r.out_headers)
    return [r.wfile.getvalue()]
