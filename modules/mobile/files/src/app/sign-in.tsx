import { config } from "@repo/config";
import { email as emailSchema } from "@repo/validators/common";
import { Link } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, View } from "react-native";
import { ErrorBanner } from "@mobile/components/error-banner";
import { Screen } from "@mobile/components/screen";
import { TextField } from "@mobile/components/text-field";
import { Button } from "@mobile/components/ui/button";
import { Text } from "@mobile/components/ui/text";
import { auth } from "@mobile/lib/auth";
import { useSession } from "@mobile/lib/session";

/** Sign in, and answer the message to show, or `null` once the session cookie is stored. */
async function attemptSignIn(
  email: string,
  password: string
): Promise<string | null> {
  try {
    const result = await auth.signIn.email({ email, password });
    return result.error
      ? (result.error.message ?? "Invalid email or password")
      : null;
  } catch {
    return "The api cannot be reached. Check the connection and try again.";
  }
}

/** Email and password sign-in on the client instance. */
export default function SignIn() {
  const { refresh } = useSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function submit() {
    const parsed = emailSchema.safeParse(email);
    if (!parsed.success || password.length === 0) {
      setError("Enter your email and password.");
      return;
    }
    setError(null);
    setLoading(true);
    const message = await attemptSignIn(parsed.data, password);
    setLoading(false);
    if (message) {
      setError(message);
      return;
    }
    await refresh();
  }

  return (
    <KeyboardAvoidingView
      // "height" does nothing here: the `flex-1` class wins over the `flex: 0` it sets.
      behavior="padding"
      className="bg-background flex-1"
    >
      <Screen>
        <Text className="text-foreground text-2xl font-bold">
          {config.app.name}
        </Text>
        <Text className="text-foreground text-3xl font-bold">
          Sign in to your account
        </Text>
        {error ? <ErrorBanner message={error} /> : null}
        <TextField
          label="Email"
          placeholder="you@example.com"
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          autoComplete="email"
          keyboardType="email-address"
          textContentType="emailAddress"
        />
        <TextField
          label="Password"
          placeholder="Enter your password"
          value={password}
          onChangeText={setPassword}
          autoComplete="current-password"
          secureTextEntry
          textContentType="password"
          onSubmitEditing={submit}
        />
        <Button
          size="lg"
          className="h-12 rounded-lg sm:h-12"
          aria-busy={loading}
          disabled={loading}
          onPress={submit}
        >
          {loading ? (
            <ActivityIndicator
              size="small"
              className="text-primary-foreground"
            />
          ) : null}
          <Text>Sign in</Text>
        </Button>
        <View className="flex-row justify-center gap-1">
          <Text className="text-muted-foreground">Don’t have an account?</Text>
          <Link
            href="/sign-up"
            replace
            className="text-foreground font-semibold"
          >
            Sign up
          </Link>
        </View>
      </Screen>
    </KeyboardAvoidingView>
  );
}
