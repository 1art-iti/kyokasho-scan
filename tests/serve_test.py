"""テスト専用サーバー：プロジェクト全体を配信し、テスト結果のファイルを tests/out に受け取る（このPCの中だけ）。"""
import functools, os, re, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools"))
import http.server
from serve import Handler, ROOT

OUT = os.path.join(ROOT, "tests", "out")


class TestHandler(Handler):
    def do_PUT(self):
        name = re.fullmatch(r"/save/([A-Za-z0-9_.-]{1,60})", self.path)
        if not name or self.headers.get("Origin") != f"http://localhost:{self.server.server_port}":
            return self.send_error(403)
        os.makedirs(OUT, exist_ok=True)
        with open(os.path.join(OUT, name[1]), "wb") as f:
            f.write(self.rfile.read(int(self.headers["Content-Length"])))
        self.send_response(204)
        self.end_headers()


if __name__ == "__main__":
    http.server.ThreadingHTTPServer(("127.0.0.1", 8766), functools.partial(TestHandler, directory=ROOT)).serve_forever()
