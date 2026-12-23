import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'ui.dart';

/// What the app checks before it sends a category: a name of 1 to 100, a description to 500.
Map<String, String> checkCategory(String name, String description) {
  final errors = <String, String>{};
  if (name.trim().isEmpty) {
    errors['name'] = 'Enter a name';
  } else if (name.length > 100) {
    errors['name'] = 'Use 100 characters or fewer';
  }
  if (description.length > 500) {
    errors['description'] = 'Use 500 characters or fewer';
  }
  return errors;
}

/// A category form that creates the category through the demo API. Back asks before it drops what
/// was typed; [onLeave] leaves the form.
class CategoryForm extends StatefulWidget {
  const CategoryForm({super.key, required this.onLeave});

  final VoidCallback onLeave;

  @override
  State<CategoryForm> createState() => _CategoryFormState();
}

class _CategoryFormState extends State<CategoryForm> {
  final _name = TextEditingController();
  final _description = TextEditingController();
  Map<String, String> _errors = {};
  bool _saving = false;
  bool _saved = false;

  @override
  void dispose() {
    _name.dispose();
    _description.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final name = _name.text;
    final errors = checkCategory(name, _description.text);
    setState(() => _errors = errors);
    if (errors.isNotEmpty) return;
    setState(() => _saving = true);
    try {
      final answer = await call(
        'POST',
        '/categories',
        body: {
          'name': name,
          'description': _description.text.isEmpty ? null : _description.text,
        },
      );
      if (answer.ok) {
        setState(() => _saved = true);
        return;
      }
      setState(() => _errors = {'name': answer.nameError});
    } on Exception catch (error) {
      setState(() => _errors = {'name': 'The API cannot be reached: $error'});
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _leave() async {
    if (_name.text.isEmpty && _description.text.isEmpty) {
      widget.onLeave();
      return;
    }
    final discard = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Discard changes?'),
        content: const Text('The category is not saved.'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Keep editing'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Discard'),
          ),
        ],
      ),
    );
    if (discard ?? false) widget.onLeave();
  }

  @override
  Widget build(BuildContext context) {
    if (_saved) return const Success('Category saved');
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (popped, _) {
        if (!popped) _leave();
      },
      child: _fields(context),
    );
  }

  Widget _fields(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text('New category', style: Theme.of(context).textTheme.headlineSmall),
        const SizedBox(height: 16),
        LabelledField(
          id: 'name',
          label: 'Name',
          controller: _name,
          error: _errors['name'],
        ),
        LabelledField(
          id: 'description',
          label: 'Description',
          controller: _description,
          error: _errors['description'],
          multiline: true,
        ),
        SubmitButton(
          label: _saving ? 'Saving…' : 'Save category',
          onPressed: _saving ? null : _submit,
        ),
      ],
    );
  }
}
