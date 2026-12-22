import { useEffect, useState } from "react";
import { SignOut, Storefront, UserPlus } from "@phosphor-icons/react";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Divider } from "@astryxdesign/core/Divider";
import { Drawer, DrawerHeader } from "@astryxdesign/core/Drawer";
import { FormLayout } from "@astryxdesign/core/FormLayout";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { MetadataList, MetadataListItem } from "@astryxdesign/core/MetadataList";
import { Selector } from "@astryxdesign/core/Selector";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { useToast } from "@astryxdesign/core/Toast";
import { VStack } from "@astryxdesign/core/VStack";

import { api, ApiError } from "@/api/client";
import type { AuthUser, StoreProfile, UserRole } from "@/api/types";

interface AccountDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  user: AuthUser;
  store: StoreProfile | null;
  onStoreUpdated: (store: StoreProfile) => void;
  onLogout: () => Promise<void>;
}

const ROLE_OPTIONS = [
  { value: "CASHIER", label: "Cashier (Billing & Customers)" },
  { value: "MANAGER", label: "Manager (Catalog, Stock, Purchases & Reports)" },
  { value: "OWNER", label: "Owner (Full Access + Returns & Staff)" },
];

/** Right-docked account, store profile, and staff RBAC management drawer. */
export function AccountDrawer({
  isOpen,
  onClose,
  user,
  store,
  onStoreUpdated,
  onLogout,
}: AccountDrawerProps) {
  const showToast = useToast();
  const isOwner = user.role === "OWNER";

  const [storeForm, setStoreForm] = useState({
    name: store?.name ?? "Kairali Fresh",
    subtitle: store?.subtitle ?? "കൈരളി ഫ്രഷ്",
    gstin: store?.gstin ?? "",
    state_code: store?.state_code ?? "32",
    phone: store?.phone ?? "",
    address: store?.address ?? "",
    receipt_footer: store?.receipt_footer ?? "",
  });
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [newUser, setNewUser] = useState<{
    name: string;
    email: string;
    password: string;
    role: UserRole;
  }>({ name: "", email: "", password: "", role: "CASHIER" });
  const [error, setError] = useState<string | null>(null);
  const [isSavingStore, setIsSavingStore] = useState(false);
  const [isAddingUser, setIsAddingUser] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    if (store) {
      setStoreForm({
        name: store.name,
        subtitle: store.subtitle,
        gstin: store.gstin ?? "",
        state_code: store.state_code,
        phone: store.phone ?? "",
        address: store.address ?? "",
        receipt_footer: store.receipt_footer,
      });
    }
    if (isOwner) {
      void api.listUsers().then((res) => setUsers(res.items)).catch(() => {});
    }
  }, [isOpen, store, isOwner]);

  const handleSaveStore = async () => {
    setIsSavingStore(true);
    setError(null);
    try {
      const res = await api.updateStore(storeForm);
      onStoreUpdated(res.store);
      showToast({ body: "Store profile updated", type: "info" });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not update store profile.");
    } finally {
      setIsSavingStore(false);
    }
  };

  const handleCreateUser = async () => {
    setIsAddingUser(true);
    setError(null);
    try {
      const res = await api.createUser(newUser);
      setUsers((prev) => [...prev, res.item]);
      setNewUser({ name: "", email: "", password: "", role: "CASHIER" });
      showToast({ body: `Added staff account for ${res.item.name}`, type: "info" });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not add staff account.");
    } finally {
      setIsAddingUser(false);
    }
  };

  return (
    <Drawer
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      side="end"
      width={440}
      label="Account and Store Settings"
    >
      <VStack gap={4}>
        <DrawerHeader
          title={user.name}
          subtitle={user.email}
          onOpenChange={(open) => {
            if (!open) onClose();
          }}
          hasDivider
        />

        <MetadataList columns={2}>
          <MetadataListItem label="Signed-in Role">
            <Badge
              variant={
                user.role === "OWNER" ? "info" : user.role === "MANAGER" ? "warning" : "neutral"
              }
              label={user.role}
            />
          </MetadataListItem>
          <MetadataListItem label="Store">
            <Text weight="semibold">{store?.name ?? "Kairali Fresh"}</Text>
          </MetadataListItem>
        </MetadataList>

        <Button
          variant="secondary"
          icon={<Icon icon={SignOut} size="sm" />}
          label="Sign Out"
          onClick={() => void onLogout()}
        />

        {error && <Banner status="error" title={error} />}

        {isOwner && (
          <>
            <Divider />
            <VStack gap={3}>
              <HStack gap={2} align="center">
                <Icon icon={Storefront} size="sm" color="accent" />
                <Heading level={3} weight="semibold">
                  Store Profile
                </Heading>
              </HStack>
              <FormLayout>
                <TextInput
                  label="Store Name"
                  value={storeForm.name}
                  onChange={(val) => setStoreForm((p) => ({ ...p, name: val }))}
                />
                <TextInput
                  label="Malayalam Subtitle"
                  value={storeForm.subtitle}
                  onChange={(val) => setStoreForm((p) => ({ ...p, subtitle: val }))}
                />
                <TextInput
                  label="GSTIN"
                  value={storeForm.gstin}
                  onChange={(val) => setStoreForm((p) => ({ ...p, gstin: val }))}
                />
                <TextInput
                  label="Phone"
                  value={storeForm.phone}
                  onChange={(val) => setStoreForm((p) => ({ ...p, phone: val }))}
                />
                <TextInput
                  label="Address"
                  value={storeForm.address}
                  onChange={(val) => setStoreForm((p) => ({ ...p, address: val }))}
                />
                <TextInput
                  label="Receipt Footer"
                  value={storeForm.receipt_footer}
                  onChange={(val) => setStoreForm((p) => ({ ...p, receipt_footer: val }))}
                />
              </FormLayout>
              <Button
                variant="primary"
                label={isSavingStore ? "Saving..." : "Save Store Profile"}
                isLoading={isSavingStore}
                onClick={() => void handleSaveStore()}
              />
            </VStack>

            <Divider />
            <VStack gap={3}>
              <HStack gap={2} align="center">
                <Icon icon={UserPlus} size="sm" color="accent" />
                <Heading level={3} weight="semibold">
                  Staff Accounts ({users.length})
                </Heading>
              </HStack>

              <VStack gap={2}>
                {users.map((u, idx) => (
                  <VStack key={u.id} gap={1.5}>
                    <HStack justify="between" align="center" gap={2}>
                      <VStack gap={0.5}>
                        <Text weight="semibold">{u.name}</Text>
                        <Text type="supporting" className="code-mono">
                          {u.email}
                        </Text>
                      </VStack>
                      <HStack gap={2} align="center">
                        <Badge
                          variant={
                            u.is_active === 0
                              ? "neutral"
                              : u.role === "OWNER"
                                ? "info"
                                : u.role === "MANAGER"
                                  ? "warning"
                                  : "neutral"
                          }
                          label={u.is_active === 0 ? "Disabled" : u.role}
                        />
                        {u.id !== user.id && (
                          <Button
                            size="sm"
                            variant="ghost"
                            label={u.is_active === 1 ? "Disable" : "Enable"}
                            onClick={() => {
                              setError(null);
                              void api
                                .updateUser(u.id, { is_active: u.is_active === 0 })
                                .then((res) => {
                                  setUsers((prev) =>
                                    prev.map((item) => (item.id === u.id ? res.item : item)),
                                  );
                                  showToast({
                                    body: `${res.item.name} ${res.item.is_active ? "enabled" : "disabled"}`,
                                    type: "info",
                                  });
                                })
                                .catch((err) => {
                                  setError(
                                    err instanceof ApiError
                                      ? err.message
                                      : "Could not update staff status.",
                                  );
                                });
                            }}
                          />
                        )}
                      </HStack>
                    </HStack>
                    {idx < users.length - 1 && <Divider />}
                  </VStack>
                ))}
              </VStack>

              <FormLayout>
                <TextInput
                  label="New Staff Name"
                  placeholder="Meera Krishnan"
                  value={newUser.name}
                  onChange={(val) => setNewUser((p) => ({ ...p, name: val }))}
                />
                <TextInput
                  label="New Staff Email"
                  type="email"
                  placeholder="meera@kairalifresh.in"
                  value={newUser.email}
                  onChange={(val) => setNewUser((p) => ({ ...p, email: val }))}
                />
                <TextInput
                  label="Temporary Password"
                  type="password"
                  placeholder="Minimum 6 characters"
                  value={newUser.password}
                  onChange={(val) => setNewUser((p) => ({ ...p, password: val }))}
                />
                <Selector
                  label="Role"
                  options={ROLE_OPTIONS}
                  value={newUser.role}
                  onChange={(val) =>
                    setNewUser((p) => ({ ...p, role: (val as UserRole) || "CASHIER" }))
                  }
                />
              </FormLayout>
              <Button
                variant="secondary"
                label={isAddingUser ? "Adding..." : "Add Staff Account"}
                isLoading={isAddingUser}
                onClick={() => void handleCreateUser()}
              />
            </VStack>
          </>
        )}
      </VStack>
    </Drawer>
  );
}
