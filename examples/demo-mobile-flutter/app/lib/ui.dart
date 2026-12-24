import 'package:material_ui/material_ui.dart';

/// A labelled text field. The identifier wraps the TextField itself, so it lands on the text
/// field's own node (Android: its resource-id). The error is a Text of its own with the
/// identifier `<id>-error`: an InputDecoration's errorText would have no identifier.
class LabelledField extends StatelessWidget {
  const LabelledField({
    super.key,
    required this.id,
    required this.label,
    required this.controller,
    this.error,
    this.obscure = false,
    this.multiline = false,
    this.keyboard,
  });

  final String id;
  final String label;
  final TextEditingController controller;
  final String? error;
  final bool obscure;
  final bool multiline;
  final TextInputType? keyboard;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Semantics(
            identifier: id,
            child: TextField(
              controller: controller,
              obscureText: obscure,
              keyboardType: keyboard,
              maxLines: multiline ? 3 : 1,
              decoration: InputDecoration(
                labelText: label,
                border: const OutlineInputBorder(),
                enabledBorder: error == null
                    ? null
                    : const OutlineInputBorder(
                        borderSide: BorderSide(color: Colors.red),
                      ),
              ),
            ),
          ),
          FieldError(id: id, error: error),
        ],
      ),
    );
  }
}

/// A field's error, found by `<id>-error`.
class FieldError extends StatelessWidget {
  const FieldError({super.key, required this.id, this.error});

  final String id;
  final String? error;

  @override
  Widget build(BuildContext context) {
    final text = error;
    if (text == null) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(top: 4),
      child: Semantics(
        identifier: '$id-error',
        child: Text(text, style: const TextStyle(color: Colors.red)),
      ),
    );
  }
}

/// A full-width button, found by its identifier and its text.
class SubmitButton extends StatelessWidget {
  const SubmitButton({super.key, required this.label, required this.onPressed});

  final String label;
  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      identifier: 'submit',
      child: SizedBox(
        width: double.infinity,
        child: FilledButton(onPressed: onPressed, child: Text(label)),
      ),
    );
  }
}

/// What shows once a form is accepted, found by the identifier `success`.
class Success extends StatelessWidget {
  const Success(this.text, {super.key});

  final String text;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      identifier: 'success',
      child: Text(
        text,
        style: const TextStyle(fontSize: 20, color: Colors.green),
      ),
    );
  }
}

/// A text with an identifier of its own, kept apart from the texts around it.
class Named extends StatelessWidget {
  const Named({super.key, required this.id, required this.text});

  final String id;
  final String text;

  @override
  Widget build(BuildContext context) {
    return Semantics(identifier: id, container: true, child: Text(text));
  }
}
