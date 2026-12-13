def format_processing_error(raw_error: str | None) -> str | None:
    """Translates raw technical ingestion errors into concise, user-facing Spanish explanations."""
    if not raw_error or not raw_error.strip():
        return None
    normalized = " ".join(raw_error.strip().split())
    lower = normalized.lower()

    if "extracted text limit" in lower:
        return (
            "El documento superó el límite máximo de texto extraíble permitido. "
            "Reintenta el procesamiento o divide el archivo en partes más pequeñas."
        )
    if "indexing chunk limit" in lower:
        return "El documento superó el límite máximo de fragmentos indexables."
    if "200-page limit" in lower:
        return "El PDF supera el límite máximo de 200 páginas permitido."
    if "no extractable text" in lower:
        return (
            "No se detectó texto extraíble en el archivo. Si se trata de un PDF escaneado, "
            "activa el nivel Equilibrado con OCR en Configuración IA y vuelve a intentarlo."
        )
    if "timed out" in lower or "timeout" in lower:
        return (
            "La conversión excedió el tiempo máximo de espera del servidor. "
            "Intenta re-procesar el documento o usa un nivel más liviano en Configuración IA."
        )
    if "archive expansion limit" in lower or "invalid docx" in lower or "invalid xlsx" in lower or "invalid pptx" in lower:
        return "El archivo Office está dañado o supera el límite seguro de expansión."
    if "unsupported document mime" in lower or "unsupported mime" in lower:
        return "El formato del archivo no es compatible con el motor de conversión actual."
    if "does not exist" in lower:
        return "No se encontró el archivo original en el almacenamiento del servidor."
    if "extraction size limit" in lower:
        return "El archivo supera el tamaño máximo permitido para extracción."
    if "16 megapixel" in lower:
        return "La imagen supera el límite máximo de 16 megapíxeles para OCR."
    if "mineru" in lower and ("failed" in lower or "without producing" in lower):
        return (
            "El motor de conversión local no pudo procesar el documento. "
            "Puedes reintentar el procesamiento o revisar el nivel configurado en Configuración IA."
        )
    if "document indexing failed" in lower:
        return "Ocurrió un error al indexar el documento. Puedes reintentar el procesamiento."

    # Keep unknown messages concise and strip file paths if any appeared.
    sanitized = normalized[:220] + ("…" if len(normalized) > 220 else "")
    return sanitized
