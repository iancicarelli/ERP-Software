from typing import Any, Dict
import reflex as rx
from ...dtos.work_orders.order_detail_dto import OrderDetailDTO
from ...states.detail.generic_detail_state import GenericDetailState
from ...config.settings import API_BASE_URL
from ...states.relations.order_dropdown_state import OrderDropdownState
from ...states.cache.cache_signal_state import CacheSignalState

API_URL = f"{API_BASE_URL}/ordenes/"

# Columnas con fecha y hora en la base. Las demás son solo días.
FECHAS_CON_HORA = ("fecha_programado", "fecha_instalado", "kobo_submission_time")


class OrderDetailState(GenericDetailState):
    orden: OrderDetailDTO | None = None
    # Fechas con hora tal como quedaron en el formulario al cargar.
    _fechas_cargadas: Dict[str, Any] = {}

    def get_entity_name(self) -> str:
        return "orden"

    def get_dto_class(self) -> Any:
        return OrderDetailDTO

    def get_endpoint(self) -> str:
        return "/ordenes/"

    def hook_process_data(self, data: Dict) -> Dict:
        # Campos renderizados como input type="date" → requieren YYYY-MM-DD
        campos_fecha = [
            "fecha_ingreso", "fecha_cierre",
            "fecha_pago", "fecha_instalado",
            "fecha_contrato", "kobo_submission_time",
        ]
        for campo in campos_fecha:
            val = data.get(campo)
            if val and isinstance(val, str) and len(val) > 10:
                data[campo] = val[:10]

        # Campos renderizados como input type="datetime-local" → requieren
        # YYYY-MM-DDTHH:MM. No se truncan a 10 (el form los recorta a 16).
        campos_datetime = ["fecha_programado"]
        for campo in campos_datetime:
            val = data.get(campo)
            if val and isinstance(val, str) and len(val) > 16:
                data[campo] = val[:16]

        self._fechas_cargadas = {campo: data.get(campo) for campo in FECHAS_CON_HORA}

        id_sync = {
            "servicio": "servicio_id",
            "estado":   "estado_id",
            "zona":     "zona_id",
            "sector":   "sector_id",
            "vendedor": "vendedor_id",
            "tecnico":  "tecnico_id",
            "causa":    "causa_id",
        }
        for api_field, id_field in id_sync.items():
            val = data.get(api_field)
            if isinstance(val, int) and val > 0:
                data[id_field] = val

        return data

    def _fechas_editadas(self, *campos: str) -> Dict[str, Any]:
        """
        Solo las fechas que cambiaron. El formulario las recorta (algunas al
        día), así que mandar una sin tocar le borraría la hora. La API no toca
        lo que no recibe.
        """
        actuales = {campo: getattr(self.orden, campo) or None for campo in campos}
        return {
            campo: valor
            for campo, valor in actuales.items()
            if valor != (self._fechas_cargadas.get(campo) or None)
        }

    async def update_field(self, field: str, value: Any):
        self._update_field(field, value)

        if not self.orden:
            return

        _SELECT_FIELDS = {
            "vendedor_str", "zona_str", "sector_str",
            "servicio_str", "estado_str", "causa_str", "tecnico_str",
        }

        if field not in _SELECT_FIELDS:
            return

        dropdown = await self.get_state(OrderDropdownState)

        if field == "vendedor_str":
            resolved = OrderDropdownState.get_id_by_label(
                dropdown.vendedores_options, value
            )
            self.orden.vendedor_id = resolved
            self.orden.vendedor = resolved
        elif field == "zona_str":
            resolved = OrderDropdownState.get_id_by_label(
                dropdown.zonas_options, value
            )
            self.orden.zona_id = resolved
            self.orden.zona = resolved
            self.orden.sector_str = ""
            self.orden.sector_id = 0
            self.orden.sector = 0
            dropdown.filter_sectores_by_zona_id(resolved)
        elif field == "sector_str":
            resolved = OrderDropdownState.get_id_by_label(
                dropdown.sectores_filtrados_options, value
            )
            self.orden.sector_id = resolved
            self.orden.sector = resolved
        elif field == "servicio_str":
            resolved = OrderDropdownState.get_id_by_label(
                dropdown.servicios_options, value
            )
            self.orden.servicio_id = resolved
            self.orden.servicio = resolved
        elif field == "estado_str":
            resolved = OrderDropdownState.get_id_by_label(
                dropdown.estados_options, value
            )
            self.orden.estado_id = resolved
            self.orden.estado = resolved
        elif field == "causa_str":
            resolved = OrderDropdownState.get_id_by_label(
                dropdown.causas_options, value
            )
            self.orden.causa_id = resolved
            self.orden.causa = resolved
        elif field == "tecnico_str":
            resolved = OrderDropdownState.get_id_by_label(
                dropdown.tecnicos_options, value
            )
            self.orden.tecnico_id = resolved
            self.orden.tecnico = resolved

        setattr(self, "orden", self.orden)

    def toggle_bool(self, field: str, value: bool):
        self._toggle_bool(field, value)

    def update_value(self, field: str, value: Any):
        self._update_value(field, value)

    async def load_order_by_id(self, order_id: int):
        salida = await self._load_by_id(order_id)
        if salida is not None:
            yield salida
            return
        from ...states.work_orders.order_notas_state import OrderNotasState
        yield OrderNotasState.load_notas_for_current_order(order_id)

    def redirect_if_empty(self):
        if not self.orden:
            return rx.redirect("/orders")

    async def save_entity(self):
        if not self.orden:
            return

        if not self.orden.id or self.orden.id <= 0:
            yield rx.toast.error("No se puede actualizar una orden sin ID")
            return

        if self.es_tecnico:
            async for evento in self._guardar_avance():
                yield evento
            return

        self.is_saving = True
        self.error = None

        try:
            if not self.orden.rut or not self.orden.rut.strip():
                yield rx.toast.warning("Debe ingresar el RUT")
                return
            if not self.orden.nombre1 or not self.orden.nombre1.strip():
                yield rx.toast.warning("Debe ingresar el nombre")
                return
            if not self.orden.apellido1 or not self.orden.apellido1.strip():
                yield rx.toast.warning("Debe ingresar el apellido paterno")
                return

            zona_val = self.orden.zona_id or self.orden.zona
            if not zona_val or zona_val <= 0:
                yield rx.toast.warning("Debe seleccionar una zona")
                return
            sector_val = self.orden.sector_id or self.orden.sector
            if not sector_val or sector_val <= 0:
                yield rx.toast.warning("Debe seleccionar un sector")
                return
            vendedor_val = self.orden.vendedor_id or self.orden.vendedor
            if not vendedor_val or vendedor_val <= 0:
                yield rx.toast.warning("Debe seleccionar un vendedor")
                return
            estado_val = self.orden.estado_id or self.orden.estado
            if not estado_val or estado_val <= 0:
                yield rx.toast.warning("Debe seleccionar un estado")
                return
            servicio_val = self.orden.servicio_id or self.orden.servicio
            if not servicio_val or servicio_val <= 0:
                yield rx.toast.warning("Debe seleccionar un servicio")
                return

            put_payload = {
                "rut": self.orden.rut,
                "nombre1": self.orden.nombre1,
                "apellido1": self.orden.apellido1,
                "apellido2": self.orden.apellido2 or "",
                "direccion": self.orden.direccion or "",
                "email": self.orden.email or "",
                "tel": self.orden.tel or "",
                "contrato_nuevo": self.orden.contrato_nuevo,
                "fecha_contrato": str(self.orden.fecha_contrato) if self.orden.fecha_contrato else None,
                "modificacion_plan": self.orden.modificacion_plan,
                "migracion": self.orden.migracion,
                "traslado": self.orden.traslado,
                "servicio": self.orden.servicio_id or self.orden.servicio or None,
                "anexos_extras": self.orden.anexos_extras,
                "anexos_extras_exterior": self.orden.anexos_extras_exterior,
                "sintonizadores": self.orden.sintonizadores,
                "extensores_wifi": self.orden.extensores_wifi,
                "metros_extras": self.orden.metros_extras,
                "metros_ducto": self.orden.metros_ducto,
                "monto": self.orden.monto,
                "pago_instalacion": self.orden.pago_instalacion,
                "costo_instalacion": self.orden.costo_instalacion,
                "costo_metros_extras": self.orden.costo_metros_extras,
                "coordenadas": self.orden.coordenadas or "",
                "medidor_luz": self.orden.medidor_luz,
                "ducto": self.orden.ducto,
                "poda": self.orden.poda,
                "vecino": self.orden.vecino,
                "postacion": self.orden.postacion,
                "postes": self.orden.postes,
                "observacion_vendedor": self.orden.observacion_vendedor or "",
                "observacion": self.orden.observacion or "",
                "abierto": self.orden.abierto,
                "evaluacion": self.orden.evaluacion,
                "bienvenida": self.orden.bienvenida,
                "estado": self.orden.estado_id or self.orden.estado or None,
                **({"causa": self.orden.causa_id or self.orden.causa} if (self.orden.causa_id and self.orden.causa_id > 0) or (self.orden.causa and self.orden.causa > 0) else {}),
                "comision": self.orden.comision,
                "comision_pagada": self.orden.comision_pagada,
                "fecha_pago": str(self.orden.fecha_pago) if self.orden.fecha_pago else None,
                "tecnico": (self.orden.tecnico_id or self.orden.tecnico) if (self.orden.tecnico_id and self.orden.tecnico_id > 0) or (self.orden.tecnico and self.orden.tecnico > 0) else None,
                "tecnico2": self.orden.tecnico2 or "",
                "vendedor": self.orden.vendedor_id or self.orden.vendedor or None,
                "zona": self.orden.zona_id or self.orden.zona or None,
                "sector": self.orden.sector_id or self.orden.sector or None,
                "koboid": self.orden.koboid,
                "koboid_serie": self.orden.koboid_serie,
                "kobo_asset_uid": self.orden.kobo_asset_uid or "",
                **self._fechas_editadas(*FECHAS_CON_HORA),
            }

            response = await self.fetch_with_auth(
                url=f"{API_URL}{self.orden.id}/",
                method="PUT",
                json_data=put_payload,
            )

            if not response:
                yield rx.toast.error("No se pudo conectar con el servidor")
                return

            if response.status_code == 401:
                yield self.logout()
                return

            if response.status_code == 200:
                data = response.json()
                data = self.hook_process_data(data)

                STR_FIELDS_TO_PRESERVE = [
                    "servicio_str", "estado_str", "causa_str",
                    "zona_str", "zona_zona", "sector_str", "sector_sector",
                    "vendedor_str", "tecnico_str",
                ]
                for f in STR_FIELDS_TO_PRESERVE:
                    current_val = getattr(self.orden, f, None)
                    if data.get(f) is None and current_val is not None:
                        data[f] = current_val

                self.orden = OrderDetailDTO(**data)
                yield rx.toast.success("Orden actualizada correctamente")
                yield CacheSignalState.invalidate(self.get_endpoint())
                yield rx.redirect("/orders")
            else:
                yield rx.toast.error(
                    f"Error al actualizar: {self._parse_error_response(response)}"
                )

        except Exception as e:
            yield rx.toast.error(f"Error procesando la solicitud: {str(e)}")

        finally:
            self.is_saving = False

    async def _guardar_avance(self):
        """El técnico solo manda sus campos: el PUT completo le daría 403."""
        payload = {
            "observacion": self.orden.observacion or "",
            **self._fechas_editadas("fecha_programado", "fecha_instalado"),
        }
        estado = self.orden.estado_id or self.orden.estado
        if estado:
            payload["estado"] = estado

        self.is_saving = True
        yield

        try:
            response = await self.fetch_with_auth(
                url=f"{API_URL}{self.orden.id}/",
                method="PATCH",
                json_data=payload,
            )
        finally:
            self.is_saving = False

        if response is None:
            yield rx.toast.error("No se pudo conectar con el servidor")
        elif response.status_code == 401:
            yield self.logout()
        elif response.status_code == 200:
            yield rx.toast.success("Avance guardado")
            yield CacheSignalState.invalidate(self.get_endpoint())
            yield rx.redirect("/orders")
        else:
            yield rx.toast.error(
                f"Error al guardar: {self._parse_error_response(response)}"
            )
