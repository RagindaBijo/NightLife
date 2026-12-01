import { Stack } from 'expo-router';

export default function HomeLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown: false, // No header
      }}
    >
      <Stack.Screen name="lists" />
      <Stack.Screen name="event/[id]" />
      <Stack.Screen name="venue/[id]" />
    </Stack>
  );
}