#!/usr/bin/env python3
"""
PureTube local development server.
Serves files from this directory with CORS headers enabled.
Open http://localhost:3000 in your browser.
"""
import http.server
import socketserver
import os

PORT = 3000
DIRECTORY = os.path.dirname(os.path.abspath(__file__))

class CORSHTTPRequestHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=DIRECTORY, **kwargs)

    def end_headers(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', '*')
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate')
        self.send_header('Referrer-Policy', 'strict-origin-when-cross-origin')
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(200)
        self.end_headers()

    def log_message(self, format, *args):
        pass  # Suppress noisy logs

if __name__ == '__main__':
    with socketserver.TCPServer(('', PORT), CORSHTTPRequestHandler) as httpd:
        httpd.allow_reuse_address = True
        print(f'')
        print(f'  PureTube server running!')
        print(f'  Open this in your browser:')
        print(f'')
        print(f'    http://localhost:{PORT}')
        print(f'')
        print(f'  Press Ctrl+C to stop.')
        print(f'')
        httpd.serve_forever()
