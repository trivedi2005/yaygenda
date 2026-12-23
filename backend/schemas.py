from pydantic import AliasChoices, BaseModel, ConfigDict, Field, model_validator

VENDOR_CATEGORIES = (
    "Venues",
    "Catering",
    "Decor & Florals",
    "Photography & Video",
    "Entertainment & Music",
    "Event Planning",
    "Cakes & Desserts",
    "Beauty & Styling",
    "Rentals & AV",
    "Other",
    "Banquet Halls",
    "Flowers & Decor",
    "Bridal/Groom Clothes",
    "Photography",
    "Makeup",
    "Pandits",
    "DJ/Music",
)


class RegisterIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    email: str = Field(min_length=3, max_length=255)
    password: str = Field(min_length=12, max_length=128)
    role: str = "customer"
    phone: str = Field(pattern=r"^\+[1-9]\d{7,14}$")


class LoginIn(BaseModel):
    email: str = Field(min_length=3, max_length=255)
    password: str = Field(min_length=1, max_length=128)


class RegistrationVerifyIn(BaseModel):
    email: str = Field(min_length=3, max_length=255)
    code: str = Field(pattern=r"^\d{4,10}$")


class PasswordResetStartIn(BaseModel):
    email: str = Field(min_length=3, max_length=255)


class PasswordResetCompleteIn(BaseModel):
    email: str = Field(min_length=3, max_length=255)
    code: str = Field(pattern=r"^\d{4,10}$")
    new_password: str = Field(min_length=12, max_length=128)


class PhoneChangeStartIn(BaseModel):
    phone: str = Field(pattern=r"^\+[1-9]\d{7,14}$")
    password: str = Field(min_length=8, max_length=128)


class PhoneChangeVerifyIn(BaseModel):
    code: str = Field(pattern=r"^\d{4,10}$")


class VendorIn(BaseModel):
    business_name: str = Field(min_length=2, max_length=160)
    category: str = Field(min_length=2, max_length=80)
    description: str = ""
    city: str
    area: str = ""
    location_address: str = Field(default="", max_length=300)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    location_visible: bool = False
    phone: str = ""
    whatsapp: str = ""
    min_price: float = Field(ge=0)
    max_price: float = Field(ge=0)
    per_plate: float = Field(default=0, ge=0)
    capacity: int = Field(default=0, ge=0)
    inclusions: list[str] = Field(default_factory=list)
    exclusions: list[str] = Field(default_factory=list)
    event_types: list[str] = Field(default_factory=list, max_length=30)

    @model_validator(mode="after")
    def validate_location(self):
        if self.category not in VENDOR_CATEGORIES:
            raise ValueError("Choose a supported vendor category")
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("Provide both latitude and longitude")
        if self.location_visible and not self.location_address.strip() and self.latitude is None:
            raise ValueError("Add an address or GPS location before publishing it")
        cleaned_event_types = []
        seen_event_types = set()
        for event_type in self.event_types:
            normalized = event_type.strip()
            if not normalized or len(normalized) > 80:
                raise ValueError("Event types must contain 1 to 80 characters")
            key = normalized.casefold()
            if key not in seen_event_types:
                cleaned_event_types.append(normalized)
                seen_event_types.add(key)
        self.event_types = cleaned_event_types
        return self


class BudgetIn(BaseModel):
    city: str
    wedding_date: str = Field(validation_alias=AliasChoices("event_date", "wedding_date"))
    guests: int = Field(ge=1, le=100000)
    event_count: int = Field(ge=1, le=30)
    events: list[str] = Field(default_factory=list, max_length=30)
    tier: str
    total: float = Field(ge=0)
    allocations: dict[str, float]
    actuals: dict[str, dict[str, float]] = Field(default_factory=dict)

    @model_validator(mode="after")
    def validate_events(self):
        if "events" in self.model_fields_set and not self.events:
            raise ValueError("Select at least one event")
        if self.events and len(self.events) != self.event_count:
            raise ValueError("Event count must match the selected events")
        if any(not event.strip() or len(event) > 80 for event in self.events):
            raise ValueError("Event names must contain 1 to 80 characters")
        return self


class BudgetUpdate(BaseModel):
    city: str | None = None
    wedding_date: str | None = Field(default=None, validation_alias=AliasChoices("event_date", "wedding_date"))
    guests: int | None = Field(default=None, ge=1, le=100000)
    event_count: int | None = Field(default=None, ge=1, le=30)
    events: list[str] | None = Field(default=None, max_length=30)
    tier: str | None = None
    total: float | None = Field(default=None, ge=0)
    allocations: dict[str, float] | None = None
    actuals: dict[str, dict[str, float]] | None = None

    @model_validator(mode="after")
    def validate_events(self):
        if self.events is not None and not self.events:
            raise ValueError("Select at least one event")
        if self.events is not None and any(not event.strip() or len(event) > 80 for event in self.events):
            raise ValueError("Event names must contain 1 to 80 characters")
        if self.events is not None and self.event_count is not None and len(self.events) != self.event_count:
            raise ValueError("Event count must match the selected events")
        return self


class InquiryIn(BaseModel):
    vendor_id: int


class MessageIn(BaseModel):
    kind: str = "text"
    text: str = Field(default="", max_length=2000)
    image_url: str = Field(default="", max_length=500)
    quote: dict[str, str | int | float] = Field(default_factory=dict)

    @model_validator(mode="after")
    def validate_message(self):
        if self.kind not in ("text", "image", "quote"):
            raise ValueError("Unsupported message type")
        if self.kind == "text" and not self.text.strip():
            raise ValueError("Message cannot be empty")
        if self.kind == "quote":
            if not self.quote or len(self.quote) > 8:
                raise ValueError("A quote must contain between 1 and 8 details")
            if any(not key.strip() or len(key) > 60 or isinstance(value, str) and len(value) > 500 for key, value in self.quote.items()):
                raise ValueError("Quote details must have short labels and values")
        return self


class AvailabilityIn(BaseModel):
    date: str


class AdminReviewIn(BaseModel):
    status: str
    is_verified: bool = False


class VendorOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    business_name: str
    category: str
    description: str
    city: str
    area: str
    location_address: str = ""
    latitude: float | None = None
    longitude: float | None = None
    location_visible: bool = False
    min_price: float
    max_price: float
    per_plate: float
    capacity: int
    inclusions: list[str]
    exclusions: list[str]
    event_types: list[str] = Field(default_factory=list)
    photos: list[str]
    status: str
    is_verified: bool
