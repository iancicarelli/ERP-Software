"""Números y fechas tal como se leen en Chile."""
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

ZONA = ZoneInfo("America/Santiago")
MESES = (
    "enero", "febrero", "marzo", "abril", "mayo", "junio", "julio",
    "agosto", "septiembre", "octubre", "noviembre", "diciembre",
)


def hoy() -> date:
    return datetime.now(ZONA).date()


def miles(valor) -> str:
    return f"{round(valor or 0):,}".replace(",", ".")


def pesos(valor) -> str:
    n = round(valor or 0)
    return f"-${miles(-n)}" if n < 0 else f"${miles(n)}"


def pesos_corto(valor) -> str:
    """"$15,4 M" para gráficos y cifras grandes."""
    n = valor or 0
    if abs(n) >= 1_000_000:
        return f"{'-' if n < 0 else ''}${abs(n) / 1_000_000:.1f} M".replace(".", ",")
    return pesos(n)


def fecha(valor: str | None, vacio: str = "Sin fecha") -> str:
    """"2026-12-29" → "29-12-2026"."""
    if not valor:
        return vacio
    try:
        return date.fromisoformat(valor[:10]).strftime("%d-%m-%Y")
    except ValueError:
        return valor


def cuando(valor: str | None) -> str:
    """Fecha cercana en palabras: "Hoy", "Mañana", "Hace 3 días"."""
    if not valor:
        return ""
    dias = (date.fromisoformat(valor[:10]) - hoy()).days
    if dias in (-1, 0, 1):
        return {-1: "Ayer", 0: "Hoy", 1: "Mañana"}[dias]
    if -30 < dias < 0:
        return f"Hace {-dias} días"
    return f"En {dias} días" if 0 < dias < 8 else ""


def dia_siguiente(valor: str) -> str:
    """
    "Hasta el 15" incluye el 15, pero el `_before` de la API es exclusivo: se
    manda el 16. En pantalla sigue el 15.
    """
    try:
        return (date.fromisoformat(valor) + timedelta(days=1)).isoformat()
    except (ValueError, OverflowError):
        return valor


def plural(n: int, uno: str, varios: str | None = None) -> str:
    return f"{miles(n)} {uno if n == 1 else varios or uno + 's'}"
