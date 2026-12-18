"use client";

import { useState, useEffect } from "react";
import { cn, getNotificationStatusColor } from "@/lib/utils";
import { UserPlus, User, Phone, Mail, CheckCircle2, Truck, ShieldCheck, Trash2, Edit2, X, Loader2 } from "lucide-react";
import { api } from "@/lib/api";
import { useToast } from "@/components/ui/toaster";
import type { TrustedContact, ContactNotification } from "@/types";

export function TrustedContacts({ activeIncidentId, incidentNotifications }: { activeIncidentId?: string; incidentNotifications?: ContactNotification[] }) {
  const { toast } = useToast();
  const [contacts, setContacts] = useState<TrustedContact[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editingContact, setEditingContact] = useState<TrustedContact | null>(null);
  const [formData, setFormData] = useState({
    name: "",
    relation: "",
    phone: "",
    email: "",
    is_primary: false,
  });

  useEffect(() => {
    loadContacts();
  }, []);

  const loadContacts = async () => {
    try {
      const data = await api.listContacts();
      setContacts(data);
      setLoadError(null);
    } catch (error) {
      setLoadError((error as Error).message || "Could not load trusted contacts");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    try {
      if (editingContact) {
        await api.updateContact(editingContact.id, formData);
        toast({ title: "Contact Updated", variant: "success" });
      } else {
        await api.createContact(formData);
        toast({ title: "Contact Added", variant: "success" });
      }
      setShowForm(false);
      setEditingContact(null);
      resetForm();
      loadContacts();
    } catch (error) {
      toast({ title: "Error", description: (error as Error).message, variant: "error" });
    } finally {
      setIsLoading(false);
    }
  };

  const handleEdit = (contact: TrustedContact) => {
    setEditingContact(contact);
    setFormData({
      name: contact.name,
      relation: contact.relation || "",
      phone: contact.phone || "",
      email: contact.email || "",
      is_primary: contact.is_primary,
    });
    setShowForm(true);
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Delete this contact?")) return;
    try {
      await api.deleteContact(id);
      loadContacts();
      toast({ title: "Contact Deleted", variant: "default" });
    } catch (error) {
      toast({ title: "Error", description: (error as Error).message, variant: "error" });
    }
  };

  const resetForm = () => {
    setFormData({ name: "", relation: "", phone: "", email: "", is_primary: false });
  };

  const getNotificationForContact = (contactId: string) => {
    return incidentNotifications?.find((n) => n.contact_id === contactId);
  };

  return (
    <div className="card p-4 space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-lg font-semibold text-slate-100">
          <User className="w-5 h-5 text-cyan-500" />
          Trusted Contacts
        </h3>
        <button onClick={() => { setShowForm(true); setEditingContact(null); resetForm(); }} className="btn-primary text-sm">
          <UserPlus className="w-4 h-4" />
          Add Contact
        </button>
      </div>

      {loadError && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-red-900/60 bg-red-950/30 p-3 text-sm text-red-200" role="alert">
          <span>{loadError}</span>
          <button onClick={() => void loadContacts()} className="btn-ghost text-xs">Retry</button>
        </div>
      )}

      {contacts.length === 0 && !showForm && (
        <div className="text-center py-8 text-slate-500">
          <User className="w-12 h-12 mx-auto mb-2 opacity-30" />
          <p>No trusted contacts added yet</p>
          <p className="text-sm">Add contacts to notify them during emergencies</p>
        </div>
      )}

      <div className="space-y-2 max-h-64 overflow-y-auto scrollbar-thin">
        {contacts.map((contact) => {
          const notification = activeIncidentId ? getNotificationForContact(contact.id) : null;
          return (
            <div key={contact.id} className="flex items-center justify-between p-3 rounded-lg bg-slate-900/50 border border-slate-800">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <div className="w-10 h-10 rounded-full bg-cyan-500/20 flex items-center justify-center flex-shrink-0">
                  <User className="w-5 h-5 text-cyan-400" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-slate-100 truncate">{contact.name}</span>
                    {contact.is_primary && (
                      <span className="badge bg-emerald-500/20 text-emerald-400 border-emerald-500/30">Primary</span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 text-xs text-slate-400">
                    {contact.relation && <span>{contact.relation}</span>}
                    {contact.phone && <span className="flex items-center gap-1"><Phone className="w-3 h-3" />{contact.phone}</span>}
                    {contact.email && <span className="flex items-center gap-1"><Mail className="w-3 h-3" />{contact.email}</span>}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 ml-4 flex-shrink-0">
                {notification && (
                  <div className="flex items-center gap-1">
                    <span className={cn(
                      "badge px-2 py-1",
                      getNotificationStatusColor(notification.status)
                    )}>
                      {notification.status === "submitted" && <Truck className="w-3 h-3" />}
                      {notification.status === "delivered" && <CheckCircle2 className="w-3 h-3" />}
                      {notification.status === "acknowledged" && <ShieldCheck className="w-3 h-3" />}
                      <span className="capitalize">{notification.status.replace("_", " ")}</span>
                    </span>
                  </div>
                )}
                <button onClick={() => handleEdit(contact)} className="btn-ghost p-1.5" title="Edit">
                  <Edit2 className="w-4 h-4" />
                </button>
                <button onClick={() => handleDelete(contact.id)} className="btn-ghost p-1.5 text-crimson-400 hover:bg-crimson-500/10" title="Delete">
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Add/Edit Form */}
      {showForm && (
        <form onSubmit={handleSubmit} className="space-y-3 border-t border-slate-800 pt-4">
          <h4 className="font-medium text-slate-200">{editingContact ? "Edit Contact" : "Add Contact"}</h4>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Name *</label>
              <input
                type="text"
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                className="input"
                required
              />
            </div>
            <div>
              <label className="label">Relation</label>
              <input
                type="text"
                value={formData.relation}
                onChange={(e) => setFormData({ ...formData, relation: e.target.value })}
                className="input"
                placeholder="e.g., Mother, Friend, Roommate"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Phone</label>
              <input
                type="tel"
                value={formData.phone}
                onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                className="input"
                placeholder="+1 555-0123"
              />
            </div>
            <div>
              <label className="label">Email</label>
              <input
                type="email"
                value={formData.email}
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                className="input"
                placeholder="contact@example.com"
              />
            </div>
          </div>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={formData.is_primary}
              onChange={(e) => setFormData({ ...formData, is_primary: e.target.checked })}
              className="rounded border-slate-600 text-emerald-500 focus:ring-emerald-500"
            />
            <span className="text-sm text-slate-300">Primary contact (notified first)</span>
          </label>
          <div className="flex gap-2">
            <button type="submit" className="btn-primary flex-1" disabled={isLoading}>
              {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : editingContact ? "Save Changes" : "Add Contact"}
            </button>
            <button type="button" onClick={() => { setShowForm(false); setEditingContact(null); resetForm(); }} className="btn-outline flex-1">
              <X className="w-4 h-4" />
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Notice */}
      <div className="rounded-lg border border-amber-700/70 bg-amber-950/40 p-3 text-sm text-amber-100" role="status">
        Automated SMS and email alerts are not configured. Do not rely on VSafe to notify your contacts until delivery is enabled and verified.
      </div>
      {activeIncidentId && (
        <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-sm text-amber-300">
          <p className="font-medium">Delivery Status Legend:</p>
          <div className="flex flex-wrap gap-4 mt-1 text-xs">
            <span className="flex items-center gap-1"><Truck className="w-3 h-3" /> Submitted = Accepted by notification service</span>
            <span className="flex items-center gap-1"><CheckCircle2 className="w-3 h-3" /> Delivered = Delivery confirmed</span>
            <span className="flex items-center gap-1"><ShieldCheck className="w-3 h-3" /> Acknowledged = Contact confirmed receipt</span>
          </div>
        </div>
      )}
    </div>
  );
}