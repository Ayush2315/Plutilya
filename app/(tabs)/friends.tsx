import { Redirect } from 'expo-router';

export default function FriendsRedirect() {
  return <Redirect href={{ pathname: '/(tabs)/groups', params: { view: 'friends' } }} />;
}
