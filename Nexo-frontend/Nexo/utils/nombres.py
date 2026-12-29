from typing import Any, Mapping


def nombre_completo(
    persona: Mapping[str, Any],
    campos: tuple[str, ...] = ("nombre1", "apellido1", "apellido2"),
) -> str:
    """Une las partes del nombre que tienen valor.

    La API manda los opcionales vacíos como `null`, y `.get(campo, "")` no los
    cubre: la clave existe, así que devuelve `None`.
    """
    return " ".join(str(persona[c]).strip() for c in campos if persona.get(c))


CAMPOS_NOMBRE_LARGO = ("nombre1", "nombre2", "apellido1", "apellido2")
