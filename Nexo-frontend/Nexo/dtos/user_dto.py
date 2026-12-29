from typing import Optional

from pydantic import BaseModel


class UserDTO(BaseModel):
    """Una fila de `/api/usuarios/`."""

    id: int
    username: str
    email: Optional[str] = ""
    rol: str
    is_active: bool = True
    tecnico: Optional[int] = None
    tecnico_str: Optional[str] = ""
