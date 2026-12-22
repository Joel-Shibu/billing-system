import { useEffect, useState } from "react";
import { LockKey, SignIn, Storefront } from "@phosphor-icons/react";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Divider } from "@astryxdesign/core/Divider";
import { FormLayout } from "@astryxdesign/core/FormLayout";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Section } from "@astryxdesign/core/Section";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";

import { api, ApiError } from "@/api/client";
import type { AuthUser, DemoAccount, StoreProfile } from "@/api/types";

interface LoginPageProps {
  store: StoreProfile | null;
  dbProvider: "turso" | "sqlite";
  demoLoginEnabled: boolean;
  onAuthenticated: (user: AuthUser, store: StoreProfile) => void;
}

/**
 * Vellum-cobalt supermarket sign-in screen supporting real staff credentials
 * and optional one-click pilot role accounts (Owner / Manager / Cashier).
 */
export function LoginPage({
  store,
  dbProvider,
  demoLoginEnabled,
  onAuthenticated,
}: LoginPageProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [demoAccounts, setDemoAccounts] = useState<DemoAccount[]>([]);

  useEffect(() => {
    if (!demoLoginEnabled) return;
    void api.getDemoAccounts().then((res) => {
      if (res.enabled) setDemoAccounts(res.accounts);
    });
  }, [demoLoginEnabled]);

  const handleSignIn = async (targetEmail: string, targetPassword: string) => {
    if (!targetEmail.trim() || !targetPassword) {
      setError("Please enter your staff email and password.");
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      const res = await api.login(targetEmail.trim(), targetPassword);
      onAuthenticated(res.user, res.store);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not sign in. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-[460px]">
        <Section padding={6} className="ledger-sheet">
          <VStack gap={5}>
            <HStack justify="between" align="center" gap={3}>
              <HStack gap={3} align="center">
                <Icon icon={Storefront} size="lg" color="accent" />
                <VStack gap={0.5}>
                  <Heading level={1} weight="bold">
                    {store?.name ?? "Kairali Fresh"}
                  </Heading>
                  <Text type="supporting">
                    {store?.subtitle ?? "കൈരളി ഫ്രഷ്"} · State GST {store?.state_code ?? "32"}
                  </Text>
                </VStack>
              </HStack>
              <Badge
                variant={dbProvider === "turso" ? "success" : "neutral"}
                label={dbProvider === "turso" ? "Turso Cloud" : "Local SQLite"}
              />
            </HStack>

            <Divider />

            <form
              onSubmit={(evt) => {
                evt.preventDefault();
                void handleSignIn(email, password);
              }}
            >
              <VStack gap={4}>
                <HStack gap={2} align="center">
                  <Icon icon={LockKey} size="sm" color="accent" />
                  <Heading level={3} weight="semibold">
                    Staff Sign In
                  </Heading>
                </HStack>

                {error && <Banner status="error" title={error} />}

                <FormLayout>
                  <TextInput
                    label="Staff Email"
                    type="email"
                    isRequired
                    placeholder="owner@kairalifresh.in"
                    value={email}
                    onChange={(val) => setEmail(val)}
                  />
                  <TextInput
                    label="Password"
                    type="password"
                    isRequired
                    placeholder="Enter password"
                    value={password}
                    onChange={(val) => setPassword(val)}
                  />
                </FormLayout>

                <Button
                  type="submit"
                  variant="primary"
                  icon={<Icon icon={SignIn} size="sm" />}
                  label={isSubmitting ? "Signing in..." : "Sign In"}
                  isLoading={isSubmitting}
                />
              </VStack>
            </form>

            {demoLoginEnabled && demoAccounts.length > 0 && (
              <>
                <Divider />
                <VStack gap={3}>
                  <Text type="supporting">
                    Pilot Demo Accounts — click any role to sign in immediately:
                  </Text>
                  <VStack gap={2}>
                    {demoAccounts.map((acct) => (
                      <HStack key={acct.email} justify="between" align="center" gap={2}>
                        <VStack gap={0.5}>
                          <HStack gap={2} align="center">
                            <Text weight="semibold">{acct.name}</Text>
                            <Badge
                              variant={
                                acct.role === "OWNER"
                                  ? "info"
                                  : acct.role === "MANAGER"
                                    ? "warning"
                                    : "neutral"
                              }
                              label={acct.role}
                            />
                          </HStack>
                          <Text type="supporting" className="code-mono">
                            {acct.email}
                          </Text>
                        </VStack>
                        <Button
                          size="sm"
                          variant="secondary"
                          label="Sign In"
                          isDisabled={isSubmitting}
                          onClick={() => {
                            setEmail(acct.email);
                            setPassword(acct.password);
                            void handleSignIn(acct.email, acct.password);
                          }}
                        />
                      </HStack>
                    ))}
                  </VStack>
                </VStack>
              </>
            )}
          </VStack>
        </Section>
      </div>
    </div>
  );
}
