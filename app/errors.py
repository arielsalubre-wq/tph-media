"""Domain errors translated into HTTP responses by the app exception handler."""

from __future__ import annotations


class AppError(Exception):
    """Base class for errors that map to a predictable HTTP status."""

    status_code = 400
    detail = "Bad request"

    def __init__(self, detail: str | None = None, data: dict | None = None) -> None:
        self.detail = detail or self.__class__.detail
        # extra fields ride along in the JSON body (e.g. the id of the row a
        # 409 refers to), so the caller can act on the conflict
        self.data = data or {}
        super().__init__(self.detail)


class NotFoundError(AppError):
    status_code = 404
    detail = "Resource not found"


class ConflictError(AppError):
    status_code = 409
    detail = "Conflicting state"


class ValidationError(AppError):
    status_code = 422
    detail = "Invalid request"


class PayloadTooLargeError(AppError):
    status_code = 413
    detail = "Payload too large"
