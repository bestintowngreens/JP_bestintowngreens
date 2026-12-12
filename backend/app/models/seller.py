from pydantic import BaseModel
from typing import Optional, List, Dict, Any
from uuid import UUID
from datetime import datetime

class SellerCreate(BaseModel):
    business_name: str
    display_name: Optional[str] = None
    phone: str
    address: str
    city: str
    state: str
    pincode: str
    pan_number: Optional[str] = None
    gst_number: Optional[str] = None
    bank_account_number: Optional[str] = None
    bank_ifsc: Optional[str] = None
    bank_account_holder: Optional[str] = None

class SellerUpdate(BaseModel):
    business_name: Optional[str] = None
    display_name: Optional[str] = None
    phone: Optional[str] = None
    address: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    pincode: Optional[str] = None
    pan_number: Optional[str] = None
    gst_number: Optional[str] = None
    bank_account_number: Optional[str] = None
    bank_ifsc: Optional[str] = None
    bank_account_holder: Optional[str] = None

class SellerOut(BaseModel):
    id: UUID
    user_id: UUID
    business_name: str
    display_name: Optional[str]
    email: str
    phone: Optional[str]
    status: str
    commission_rate: float
    created_at: datetime

class ProductChangeRequestCreate(BaseModel):
    product_id: Optional[UUID] = None
    change_type: str  # 'new', 'edit', 'price_change', 'flash_deal'
    proposed_data: Dict[str, Any]

class ProductChangeRequestOut(BaseModel):
    id: UUID
    product_id: Optional[UUID]
    seller_id: UUID
    change_type: str
    status: str
    proposed_data: Dict[str, Any]
    admin_notes: Optional[str]
    created_at: datetime
    reviewed_at: Optional[datetime]

class SellerDashboardStats(BaseModel):
    total_revenue: float
    total_orders: int
    total_products: int
    pending_approvals: int
    available_balance: float
    pending_balance: float

class SellerOrderOut(BaseModel):
    order_item_id: UUID
    order_id: UUID
    product_title: str
    product_image: Optional[str]
    quantity: int
    price: float
    customer_name: str
    status: str
    tracking_number: Optional[str]
    courier_name: Optional[str]
    created_at: datetime

class PayoutOut(BaseModel):
    id: UUID
    amount: float
    commission_amount: float
    net_amount: float
    status: str
    created_at: datetime
    paid_at: Optional[datetime]

class CommissionConfigOut(BaseModel):
    id: UUID
    default_rate: float
    min_rate: float
    max_rate: float