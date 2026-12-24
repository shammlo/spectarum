import 'dart:convert';
import 'dart:io';

/// The demo API, as the Android emulator reaches the machine it runs on (10.0.2.2). Build with
/// `--dart-define=API_URL=…` to point elsewhere.
const _apiUrl = String.fromEnvironment(
  'API_URL',
  defaultValue: 'http://10.0.2.2:4010',
);

/// The demo API's own admin account: it exists only in the demo's in-memory store.
const _demoAdmin = {
  'email': 'admin@spectarum.store',
  'password': 'spectarum-admin',
};

/// An answer of the demo API: its status and JSON body.
class Answer {
  const Answer(this.status, this.body);

  final int status;
  final Map<String, dynamic> body;

  bool get ok => status >= 200 && status < 300;

  /// The name error of a DRF-style answer: `{ "name": ["category with this name already exists."] }`.
  String get nameError {
    final name = body['name'];
    return name is List && name.isNotEmpty
        ? '${name.first}'
        : 'The API answered $status';
  }
}

Future<Answer> _send(
  String method,
  String path, {
  Object? body,
  String? token,
}) async {
  final client = HttpClient();
  try {
    final request = await client.openUrl(
      method,
      Uri.parse('$_apiUrl/api/v1$path'),
    );
    request.headers.contentType = ContentType.json;
    if (token != null) request.headers.set('authorization', 'Bearer $token');
    if (body != null) request.write(jsonEncode(body));
    final response = await request.close();
    final text = await response.transform(utf8.decoder).join();
    final decoded = text.isEmpty
        ? <String, dynamic>{}
        : jsonDecode(text) as Map<String, dynamic>;
    // A record arrives as `{ "data": {…} }`.
    final data = decoded['data'];
    return Answer(
      response.statusCode,
      data is Map<String, dynamic> ? data : decoded,
    );
  } finally {
    client.close();
  }
}

/// Signs in with what was typed: the user's record, or the error the API answers.
Future<Answer> signIn(String email, String password) async {
  final login = await _send(
    'POST',
    '/auth/login',
    body: {'email': email, 'password': password},
  );
  if (!login.ok) return login;
  return _send('GET', '/auth/me', token: login.body['access_token'] as String?);
}

/// Calls the demo API as its admin.
Future<Answer> call(String method, String path, {Object? body}) async {
  final login = await _send('POST', '/auth/login', body: _demoAdmin);
  final token = login.body['access_token'] as String?;
  return _send(method, path, body: body, token: token);
}
