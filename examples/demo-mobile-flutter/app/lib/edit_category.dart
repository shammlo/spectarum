import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'category.dart';
import 'ui.dart';

/// The edit screen of a category, opened by the deep link
/// `spectarum-demo://app/categories/<id>/edit`: it loads the category from the demo API, and
/// "Save category" sends the edit back with PUT.
class EditCategoryForm extends StatefulWidget {
  const EditCategoryForm({super.key, required this.id});

  final int id;

  @override
  State<EditCategoryForm> createState() => _EditCategoryFormState();
}

class _EditCategoryFormState extends State<EditCategoryForm> {
  final _name = TextEditingController();
  final _description = TextEditingController();
  Map<String, String> _errors = {};
  bool _loaded = false;
  bool _saving = false;
  bool _saved = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _name.dispose();
    _description.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final answer = await call('GET', '/categories/${widget.id}');
      if (!mounted) return;
      if (!answer.ok) {
        setState(
          () => _errors = {
            'name': 'Category ${widget.id}: the API answered ${answer.status}',
          },
        );
        return;
      }
      _name.text = '${answer.body['name'] ?? ''}';
      _description.text = '${answer.body['description'] ?? ''}';
      setState(() => _loaded = true);
    } on Exception catch (error) {
      if (mounted) {
        setState(() => _errors = {'name': 'The API cannot be reached: $error'});
      }
    }
  }

  Future<void> _submit() async {
    final name = _name.text;
    final errors = checkCategory(name, _description.text);
    setState(() => _errors = errors);
    if (errors.isNotEmpty) return;
    setState(() => _saving = true);
    try {
      final answer = await call(
        'PUT',
        '/categories/${widget.id}',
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

  @override
  Widget build(BuildContext context) {
    if (_saved) return const Success('Category saved');
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text('Edit category', style: Theme.of(context).textTheme.headlineSmall),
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
        if (_loaded)
          SubmitButton(
            label: _saving ? 'Saving…' : 'Save category',
            onPressed: _saving ? null : _submit,
          ),
      ],
    );
  }
}
