import 'package:material_ui/material_ui.dart';

import 'ui.dart';

final _email = RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]+$');

const _seatOptions = ['1', 'Up to 5', 'Up to 20'];

/// The first and last day the start date can be: the spec's min and max.
final _firstStart = DateTime(2024);
final _lastStart = DateTime(2030, 12, 31);

/// A date as the spec writes it: `2025-03-05`.
String isoDate(DateTime date) =>
    '${date.year.toString().padLeft(4, '0')}-'
    '${date.month.toString().padLeft(2, '0')}-'
    '${date.day.toString().padLeft(2, '0')}';

/// The signup form of the web demos: email, a password of 8 or more, plan Free or Team, a company
/// when Team, seats from a dropdown, a start date from 2024 to 2030 from Flutter's date picker, the
/// terms. Checked when "Create account" is tapped.
class SignupForm extends StatefulWidget {
  const SignupForm({super.key});

  @override
  State<SignupForm> createState() => _SignupFormState();
}

class _SignupFormState extends State<SignupForm> {
  final _emailField = TextEditingController();
  final _password = TextEditingController();
  final _company = TextEditingController();
  String _plan = 'Free';
  String? _seats;
  DateTime? _start;
  bool _terms = false;
  Map<String, String> _errors = {};
  bool _done = false;

  @override
  void dispose() {
    _emailField.dispose();
    _password.dispose();
    _company.dispose();
    super.dispose();
  }

  Future<void> _pickStart() async {
    final now = DateTime.now();
    final initial = now.isBefore(_firstStart)
        ? _firstStart
        : now.isAfter(_lastStart)
        ? _lastStart
        : now;
    final picked = await showDatePicker(
      context: context,
      initialDate: _start ?? initial,
      firstDate: _firstStart,
      lastDate: _lastStart,
    );
    if (picked != null) setState(() => _start = picked);
  }

  void _submit() {
    final errors = <String, String>{};
    final email = _emailField.text.trim();
    if (email.isEmpty) {
      errors['email'] = 'Enter your email';
    } else if (!_email.hasMatch(email)) {
      errors['email'] = 'Enter a valid email';
    }
    if (_password.text.isEmpty) {
      errors['password'] = 'Enter a password';
    } else if (_password.text.length < 8) {
      errors['password'] = 'Use 8 characters or more';
    }
    if (_plan == 'Team' && _company.text.trim().isEmpty) {
      errors['company'] = 'Enter your company';
    }
    if (!_terms) errors['terms'] = 'Accept the terms to continue';
    setState(() {
      _errors = errors;
      _done = errors.isEmpty;
    });
  }

  @override
  Widget build(BuildContext context) {
    if (_done) return const Success('Account created');
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          'Create your account',
          style: Theme.of(context).textTheme.headlineSmall,
        ),
        const SizedBox(height: 16),
        LabelledField(
          id: 'email',
          label: 'Email',
          controller: _emailField,
          error: _errors['email'],
          keyboard: TextInputType.emailAddress,
        ),
        LabelledField(
          id: 'password',
          label: 'Password',
          controller: _password,
          error: _errors['password'],
          obscure: true,
        ),
        const Text('Plan'),
        Semantics(
          identifier: 'plan',
          container: true,
          child: RadioGroup<String>(
            groupValue: _plan,
            onChanged: (value) => setState(() => _plan = value ?? _plan),
            child: Column(
              children: [
                for (final option in const ['Free', 'Team'])
                  Semantics(
                    identifier: 'plan-${option.toLowerCase()}',
                    child: RadioListTile<String>(
                      value: option,
                      title: Text(option),
                    ),
                  ),
              ],
            ),
          ),
        ),
        if (_plan == 'Team')
          LabelledField(
            id: 'company',
            label: 'Company',
            controller: _company,
            error: _errors['company'],
          ),
        const Text('Seats'),
        Semantics(
          identifier: 'seats',
          container: true,
          child: DropdownButton<String>(
            value: _seats,
            hint: const Text('Choose seats'),
            isExpanded: true,
            onChanged: (value) => setState(() => _seats = value),
            // The closed button shows the choice without its option's id, so each id is on
            // the open list only.
            selectedItemBuilder: (context) => [
              for (final option in _seatOptions) Text(option),
            ],
            items: [
              for (final option in _seatOptions)
                DropdownMenuItem(
                  value: option,
                  child: Semantics(
                    identifier:
                        'seats-${option.toLowerCase().replaceAll(RegExp('[^a-z0-9]+'), '-')}',
                    child: Text(option),
                  ),
                ),
            ],
          ),
        ),
        const SizedBox(height: 16),
        const Text('Start date'),
        Semantics(
          identifier: 'start',
          container: true,
          child: OutlinedButton(
            onPressed: _pickStart,
            child: Text(_start == null ? 'Choose a date' : isoDate(_start!)),
          ),
        ),
        const SizedBox(height: 8),
        Semantics(
          identifier: 'terms',
          child: CheckboxListTile(
            value: _terms,
            onChanged: (value) => setState(() => _terms = value ?? false),
            title: const Text('I accept the terms'),
            controlAffinity: ListTileControlAffinity.leading,
          ),
        ),
        FieldError(id: 'terms', error: _errors['terms']),
        const SizedBox(height: 8),
        SubmitButton(label: 'Create account', onPressed: _submit),
      ],
    );
  }
}
