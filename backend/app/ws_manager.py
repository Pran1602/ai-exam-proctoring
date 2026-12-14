"""WebSocket connection manager for real-time Admin / Proctor dashboard updates."""

from typing import Dict, Set
from fastapi import WebSocket


class ConnectionManager:
    def __init__(self) -> None:
        self.admin_connections: Set[WebSocket] = set()
        self.latest_previews: Dict[int, str] = {}

    async def connect_admin(self, websocket: WebSocket) -> None:
        await websocket.accept()
        self.admin_connections.add(websocket)

    def disconnect_admin(self, websocket: WebSocket) -> None:
        self.admin_connections.discard(websocket)

    def set_preview(self, exam_id: int, frame_b64: str) -> None:
        self.latest_previews[exam_id] = frame_b64

    def clear_preview(self, exam_id: int) -> None:
        self.latest_previews.pop(exam_id, None)

    async def broadcast_to_admins(self, payload: dict) -> None:
        dead = []
        for ws in list(self.admin_connections):
            try:
                await ws.send_json(payload)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.admin_connections.discard(ws)


ws_manager = ConnectionManager()
