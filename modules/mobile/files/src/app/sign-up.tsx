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

/** Create the account, and answer the message to show, or `null` once signed in. */
async function attemptSignUp(input: {
  name: string;
  email: string;
  password: string;
}): Promise<string | null> {
  try {
    const result = await auth.signUp.email(input);
    return result.error
      ? (result.error.message ?? "Could not create the account")
      : null;
  } catch {
    return "The api cannot be reached. Check the connection and try again.";
  }
}

/** Account creation on the client instance, the same accounts as `apps/app`. */
export default function SignUp() {
  const { refresh } = useSession();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function submit() {
    const parsed = emailSchema.safeParse(email);
    if (name.trim().length === 0 || !parsed.success || password.length === 0) {
      setError("Enter your name, email and a password.");
      return;
    }
    setError(null);
    setLoading(true);
    const message = await attemptSignUp({
      name: name.trim(),
      email: parsed.data,
      password,
    });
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
        <Text className="text-foreground text-3xl font-bold">Sign up</Text>
        {error ? <ErrorBanner message={error} /> : null}
        <TextField
          label="Name"
          placeholder="Jane Doe"
          value={name}
          onChangeText={setName}
          autoComplete="name"
          textContentType="name"
        />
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
          placeholder="Choose a password"
          value={password}
          onChangeText={setPassword}
          autoComplete="new-password"
          secureTextEntry
          textContentType="newPassword"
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
          <Text>Create account</Text>
        </Button>
        <View className="flex-row justify-center gap-1">
          <Text className="text-muted-foreground">
            Already have an account?
          </Text>
          <Link
            href="/sign-in"
            replace
            className="text-foreground font-semibold"
          >
            Sign in
          </Link>
        </View>
      </Screen>
    </KeyboardAvoidingView>
  );
}
