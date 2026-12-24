import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'ui.dart';

/// The sign-in form: the demo API checks the email and password, and says when they are wrong.
class SignInForm extends StatefulWidget {
  const SignInForm({super.key});

  @override
  State<SignInForm> createState() => _SignInFormState();
}

class _SignInFormState extends State<SignInForm> {
  final _email = TextEditingController();
  final _password = TextEditingController();
  String? _problem;
  String? _user;

  @override
  void dispose() {
    _email.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    setState(() => _problem = null);
    String? user;
    String? problem;
    try {
      final answer = await signIn(_email.text, _password.text);
      if (answer.ok) {
        user = '${answer.body['email']}';
      } else {
        problem =
            '${answer.body['detail'] ?? 'The API answered ${answer.status}'}';
      }
    } on Exception catch (error) {
      problem = 'The API cannot be reached: $error';
    }
    if (!mounted) return;
    setState(() {
      _user = user;
      _problem = problem;
    });
  }

  @override
  Widget build(BuildContext context) {
    if (_user != null) return Success('Signed in as $_user');
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          'Sign in to your account',
          style: Theme.of(context).textTheme.headlineSmall,
        ),
        const SizedBox(height: 16),
        LabelledField(
          id: 'email',
          label: 'Email',
          controller: _email,
          keyboard: TextInputType.emailAddress,
        ),
        LabelledField(
          id: 'password',
          label: 'Password',
          controller: _password,
          obscure: true,
        ),
        FieldError(id: 'sign-in', error: _problem),
        SubmitButton(label: 'Sign in', onPressed: _submit),
      ],
    );
  }
}
