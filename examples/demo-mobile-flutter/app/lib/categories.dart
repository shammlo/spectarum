import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'ui.dart';

/// The categories, searched as you type, opened by `spectarum-demo://app/categories`. Each row is
/// `row-<id>`: a tap opens the category, and a swipe to the left shows its Delete, which asks
/// first.
class CategoriesList extends StatefulWidget {
  const CategoriesList({super.key});

  @override
  State<CategoriesList> createState() => _CategoriesListState();
}

class _CategoriesListState extends State<CategoriesList> {
  final _search = TextEditingController();
  Timer? _typing;
  String _term = '';
  List<Map<String, dynamic>>? _rows;
  String? _problem;
  int? _swiped;

  @override
  void initState() {
    super.initState();
    _search.addListener(() {
      if (_search.text == _term) return;
      _term = _search.text;
      // A moment for the next key, so a word is one request.
      _typing?.cancel();
      _typing = Timer(const Duration(milliseconds: 250), _load);
    });
    _load();
  }

  @override
  void dispose() {
    _typing?.cancel();
    _search.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final term = _term;
    final query = term.isEmpty ? '' : '?search=${Uri.encodeComponent(term)}';
    try {
      final answer = await call('GET', '/categories$query');
      // An answer to a search that was typed over since.
      if (!mounted || term != _term) return;
      setState(() {
        _problem = answer.ok ? null : 'The API answered ${answer.status}';
        if (answer.ok) {
          _rows = (answer.body['data'] as List).cast<Map<String, dynamic>>();
        }
      });
    } on Exception catch (error) {
      if (mounted) {
        setState(() => _problem = 'The API cannot be reached: $error');
      }
    }
  }

  Future<void> _delete(int id, String name) async {
    final sure = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Delete this category?'),
        content: Text(name),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Cancel'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Delete'),
          ),
        ],
      ),
    );
    if (sure != true) return;
    try {
      final answer = await call('DELETE', '/categories/$id');
      if (!mounted) return;
      setState(() {
        if (answer.ok) {
          _rows?.removeWhere((row) => row['id'] == id);
        } else {
          _problem = 'Not deleted: the API answered ${answer.status}';
        }
      });
    } on Exception catch (error) {
      if (mounted) {
        setState(() => _problem = 'The API cannot be reached: $error');
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final rows = _rows;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text('Categories', style: Theme.of(context).textTheme.headlineSmall),
        const SizedBox(height: 16),
        LabelledField(id: 'search', label: 'Search', controller: _search),
        if (_problem != null) Text(_problem!),
        if (rows != null && rows.isEmpty) const Text('No categories found'),
        for (final row in rows ?? const <Map<String, dynamic>>[])
          _CategoryRow(
            key: ValueKey(row['id']),
            id: row['id'] as int,
            name: row['name'] as String,
            description: row['description'] as String?,
            swiped: _swiped == row['id'],
            onSwipe: () => setState(() => _swiped = row['id'] as int),
            onDelete: () => _delete(row['id'] as int, row['name'] as String),
          ),
      ],
    );
  }
}

class _CategoryRow extends StatefulWidget {
  const _CategoryRow({
    super.key,
    required this.id,
    required this.name,
    required this.description,
    required this.swiped,
    required this.onSwipe,
    required this.onDelete,
  });

  final int id;
  final String name;
  final String? description;
  final bool swiped;
  final VoidCallback onSwipe;
  final VoidCallback onDelete;

  @override
  State<_CategoryRow> createState() => _CategoryRowState();
}

class _CategoryRowState extends State<_CategoryRow> {
  double _dragged = 0;

  @override
  Widget build(BuildContext context) {
    final description = widget.description;
    return Semantics(
      identifier: 'row-${widget.id}',
      container: true,
      explicitChildNodes: true,
      child: GestureDetector(
        // Else Android sees a view that scrolls sideways in every row.
        excludeFromSemantics: true,
        onHorizontalDragStart: (_) => _dragged = 0,
        onHorizontalDragUpdate: (drag) => _dragged += drag.primaryDelta ?? 0,
        onHorizontalDragEnd: (_) {
          if (_dragged < -60) widget.onSwipe();
        },
        child: Row(
          children: [
            Expanded(
              child: InkWell(
                onTap: () =>
                    Navigator.pushNamed(context, '/categories/${widget.id}'),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(minHeight: 56),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Named(id: 'name', text: widget.name),
                      if (description != null && description.isNotEmpty)
                        Named(id: 'description', text: description),
                    ],
                  ),
                ),
              ),
            ),
            if (widget.swiped)
              TextButton(
                onPressed: widget.onDelete,
                child: const Text('Delete'),
              ),
          ],
        ),
      ),
    );
  }
}

/// One category, opened by its row or by `spectarum-demo://app/categories/<id>`.
class CategoryDetail extends StatefulWidget {
  const CategoryDetail({super.key, required this.id});

  final int id;

  @override
  State<CategoryDetail> createState() => _CategoryDetailState();
}

class _CategoryDetailState extends State<CategoryDetail> {
  late final Future<Answer> _answer = call('GET', '/categories/${widget.id}');

  @override
  Widget build(BuildContext context) {
    return FutureBuilder(
      future: _answer,
      builder: (context, snapshot) {
        if (snapshot.hasError) {
          return Text('The API cannot be reached: ${snapshot.error}');
        }
        final answer = snapshot.data;
        if (answer == null) return const Text('Loading…');
        if (!answer.ok) {
          return Text(
            'Category ${widget.id}: the API answered ${answer.status}',
          );
        }
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text('Name'),
            Named(id: 'name', text: '${answer.body['name']}'),
            const SizedBox(height: 16),
            const Text('Description'),
            Named(
              id: 'description',
              text: '${answer.body['description'] ?? ''}',
            ),
          ],
        );
      },
    );
  }
}
