from pydantic import BaseModel, model_validator


class RequestModel(BaseModel):
    """The base for everything a client sends."""

    @model_validator(mode="before")
    @classmethod
    def text_must_be_storable(cls, data):
        # Valid in JSON, but Postgres cannot store a NUL and nothing can
        # encode half a surrogate pair, so both surfaced as a 500.
        if isinstance(data, dict):
            for value in data.values():
                if isinstance(value, str):
                    try:
                        value.encode()
                    except UnicodeEncodeError:
                        raise ValueError("Text contains an invalid character") from None
                    if "\x00" in value:
                        raise ValueError("Text contains an invalid character")
        return data
