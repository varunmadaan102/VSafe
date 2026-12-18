import uuid
from typing import List
from fastapi import APIRouter, Depends, HTTPException, status, Request
from sqlalchemy.orm import Session
from sqlalchemy.exc import IntegrityError

from api.database import get_db
from api.auth import get_current_user, create_audit_log
from api.models import TrustedContact, User
from api.schemas import (
    TrustedContactCreate,
    TrustedContactUpdate,
    TrustedContactResponse,
)

router = APIRouter(prefix="/contacts", tags=["contacts"])


@router.post("", response_model=TrustedContactResponse, status_code=status.HTTP_201_CREATED)
async def create_contact(
    request: TrustedContactCreate,
    http_request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    # If this is primary, unset other primary contacts
    try:
        if request.is_primary:
            db.query(TrustedContact).filter(
                TrustedContact.user_id == user.id,
                TrustedContact.is_primary.is_(True),
            ).update({TrustedContact.is_primary: False})

        contact = TrustedContact(
            user_id=user.id,
            name=request.name,
            relation=request.relation,
            phone=request.phone,
            email=request.email,
            is_primary=request.is_primary,
        )
        db.add(contact)
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="Primary contact changed concurrently; retry the request") from exc

    await create_audit_log(
        db,
        action="CONTACT_CREATED",
        entity_type="trusted_contact",
        entity_id=contact.id,
        actor_id=user.id,
        details={"name": contact.name, "is_primary": contact.is_primary},
        request=http_request,
    )

    return contact


@router.get("", response_model=List[TrustedContactResponse])
async def list_contacts(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return db.query(TrustedContact).filter(TrustedContact.user_id == user.id).order_by(TrustedContact.created_at.desc()).all()


@router.get("/{contact_id}", response_model=TrustedContactResponse)
async def get_contact(
    contact_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    contact = db.query(TrustedContact).filter(
        TrustedContact.id == contact_id,
        TrustedContact.user_id == user.id,
    ).first()
    if not contact:
        raise HTTPException(status_code=404, detail="Contact not found")
    return contact


@router.patch("/{contact_id}", response_model=TrustedContactResponse)
async def update_contact(
    contact_id: uuid.UUID,
    request: TrustedContactUpdate,
    http_request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    contact = db.query(TrustedContact).filter(
        TrustedContact.id == contact_id,
        TrustedContact.user_id == user.id,
    ).first()
    if not contact:
        raise HTTPException(status_code=404, detail="Contact not found")

    update_data = request.model_dump(exclude_unset=True)

    try:
        if update_data.get("is_primary"):
            db.query(TrustedContact).filter(
                TrustedContact.user_id == user.id,
                TrustedContact.is_primary.is_(True),
            ).update({TrustedContact.is_primary: False})

        for field, value in update_data.items():
            setattr(contact, field, value)

        db.flush()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="Primary contact changed concurrently; retry the request") from exc

    await create_audit_log(
        db,
        action="CONTACT_UPDATED",
        entity_type="trusted_contact",
        entity_id=contact.id,
        actor_id=user.id,
        details=update_data,
        request=http_request,
    )

    return contact


@router.delete("/{contact_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_contact(
    contact_id: uuid.UUID,
    http_request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    contact = db.query(TrustedContact).filter(
        TrustedContact.id == contact_id,
        TrustedContact.user_id == user.id,
    ).first()
    if not contact:
        raise HTTPException(status_code=404, detail="Contact not found")

    await create_audit_log(
        db,
        action="CONTACT_DELETED",
        entity_type="trusted_contact",
        entity_id=contact.id,
        actor_id=user.id,
        details={"name": contact.name},
        request=http_request,
    )

    db.delete(contact)

