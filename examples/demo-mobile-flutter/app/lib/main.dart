import 'package:flutter/semantics.dart';
import 'package:material_ui/material_ui.dart';

import 'categories.dart';
import 'category.dart';
import 'edit_category.dart';
import 'sign_in.dart';
import 'signup.dart';
import 'visit.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  // Android builds Flutter's accessibility tree only while an accessibility service asks for it.
  // UiAutomator2 is one, but keeping the tree on means identifiers are there from the first
  // frame, whatever connects first.
  SemanticsBinding.instance.ensureSemantics();
  runApp(const DemoApp());
}

/// The paths deep links open. `spectarum-demo://app/categories/12/edit` reaches a running app as
/// `/categories/12/edit`, and an app it starts as the whole link.
final _signInRoute = RegExp(r'^/sign-in/?$');
final _listRoute = RegExp(r'^/categories/?$');
final _detailRoute = RegExp(r'^/categories/(\d+)/?$');
final _editRoute = RegExp(r'^/categories/(\d+)/edit/?$');

/// The screen a path other than the first screen's opens, or null for one the app does not have.
Widget? _screenOf(String path) {
  if (_signInRoute.hasMatch(path)) return const SignInForm();
  if (_listRoute.hasMatch(path)) return const CategoriesList();
  final detail = _detailRoute.firstMatch(path);
  if (detail != null) return CategoryDetail(id: int.parse(detail.group(1)!));
  final edit = _editRoute.firstMatch(path);
  if (edit != null) return EditCategoryForm(id: int.parse(edit.group(1)!));
  return null;
}

/// The demo app: the signup form, a category form that saves through the demo API, a visit form
/// with Flutter's pickers, and, which deep links open, the sign-in form and the categories' list,
/// detail and edit screens.
class DemoApp extends StatelessWidget {
  const DemoApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Spectarum demo',
      onGenerateRoute: (settings) {
        final name = Uri.parse(settings.name ?? '/').path;
        if (name == '/') {
          return MaterialPageRoute(
            settings: settings,
            builder: (_) => const HomePage(),
          );
        }
        final screen = _screenOf(name);
        if (screen == null) return null;
        return MaterialPageRoute(
          settings: settings,
          builder: (_) => Screen(child: screen),
        );
      },
    );
  }
}

/// A screen of the app: its form in a scrolling list.
class Screen extends StatelessWidget {
  const Screen({super.key, required this.child, this.top});

  final Widget child;
  final Widget? top;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(24),
          children: [?top, child],
        ),
      ),
    );
  }
}

/// The first screen: the signup form, and the category and visit forms behind their links.
class HomePage extends StatefulWidget {
  const HomePage({super.key});

  @override
  State<HomePage> createState() => _HomePageState();
}

enum _Form { signup, category, visit }

class _HomePageState extends State<HomePage> {
  _Form _form = _Form.signup;

  Widget _link(String id, String text, _Form form) => Semantics(
    identifier: id,
    child: TextButton(
      onPressed: () => setState(() => _form = form),
      child: Text(text),
    ),
  );

  @override
  Widget build(BuildContext context) {
    return Screen(
      top: Wrap(
        alignment: WrapAlignment.end,
        children: [
          if (_form == _Form.signup) ...[
            _link('open-category', 'New category', _Form.category),
            _link('open-visit', 'Book a visit', _Form.visit),
          ] else
            _link('open-signup', 'Back to sign up', _Form.signup),
        ],
      ),
      child: switch (_form) {
        _Form.signup => const SignupForm(),
        _Form.category => CategoryForm(
          onLeave: () => setState(() => _form = _Form.signup),
        ),
        _Form.visit => const VisitForm(),
      },
    );
  }
}
