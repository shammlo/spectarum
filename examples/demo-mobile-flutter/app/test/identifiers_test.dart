// Where a Semantics(identifier:) ends up in the tree Appium reads, and where it is lost. These
// are the cases behind "the ids could not be selected" in a Flutter view; the docs' Mobile apps
// page lists them.
import 'package:flutter/semantics.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'semantics.dart';

Future<void> pump(WidgetTester tester, Widget child) => tester.pumpWidget(
  MaterialApp(
    home: Scaffold(body: Column(children: [child])),
  ),
);

void main() {
  testWidgets('around a TextField, the id is on the text field itself', (
    tester,
  ) async {
    final handle = tester.ensureSemantics();
    await pump(
      tester,
      Semantics(identifier: 'email', child: const TextField()),
    );
    final [node] = withId(tester, 'email');
    expect(node.getSemanticsData().hasFlag(SemanticsFlag.isTextField), isTrue);
    handle.dispose();
  });

  testWidgets(
    'around a button or a list tile, the id is on a wrapper with the control inside',
    (tester) async {
      final handle = tester.ensureSemantics();
      await pump(
        tester,
        Column(
          children: [
            Semantics(
              identifier: 'submit',
              child: FilledButton(
                onPressed: () {},
                child: const Text('Create account'),
              ),
            ),
            Semantics(
              identifier: 'terms',
              child: CheckboxListTile(
                value: false,
                onChanged: (_) {},
                title: const Text('Terms'),
              ),
            ),
          ],
        ),
      );
      final [submit] = withId(tester, 'submit');
      expect(
        submit.getSemanticsData().hasFlag(SemanticsFlag.isButton),
        isFalse,
      );
      expect(hasInside(submit, SemanticsFlag.isButton), isTrue);
      final [terms] = withId(tester, 'terms');
      expect(
        terms.getSemanticsData().hasFlag(SemanticsFlag.hasCheckedState),
        isFalse,
      );
      expect(hasInside(terms, SemanticsFlag.hasCheckedState), isTrue);
      handle.dispose();
    },
  );

  testWidgets('MergeSemantics keeps the id, on the merged node', (
    tester,
  ) async {
    final handle = tester.ensureSemantics();
    await pump(
      tester,
      MergeSemantics(
        child: Row(
          children: [
            Semantics(
              identifier: 'terms',
              child: Checkbox(value: false, onChanged: (_) {}),
            ),
            const Text('I accept the terms'),
          ],
        ),
      ),
    );
    final [merged, ...] = withId(tester, 'terms');
    expect(merged.getSemanticsData().label, 'I accept the terms');
    handle.dispose();
  });

  testWidgets(
    'ExcludeSemantics drops the id and the text: nothing can find it',
    (tester) async {
      final handle = tester.ensureSemantics();
      await pump(
        tester,
        ExcludeSemantics(
          child: Semantics(
            identifier: 'submit',
            child: FilledButton(
              onPressed: () {},
              child: const Text('Create account'),
            ),
          ),
        ),
      );
      expect(withId(tester, 'submit'), isEmpty);
      expect(
        semanticsNodes(tester)
            .any((n) => labelsIn(n).contains('Create account')),
        isFalse,
      );
      handle.dispose();
    },
  );

  testWidgets('a modal barrier hides the ids of what is behind it', (
    tester,
  ) async {
    final handle = tester.ensureSemantics();
    await pump(
      tester,
      SizedBox(
        height: 200,
        child: Stack(
          children: [
            Semantics(identifier: 'email', child: const TextField()),
            const ModalBarrier(dismissible: false),
            const BlockSemantics(child: Text('Loading')),
          ],
        ),
      ),
    );
    expect(withId(tester, 'email'), isEmpty);
    handle.dispose();
  });

  testWidgets("an InputDecoration's errorText has no id of its own", (
    tester,
  ) async {
    final handle = tester.ensureSemantics();
    await pump(
      tester,
      Semantics(
        identifier: 'email',
        child: const TextField(
          decoration: InputDecoration(errorText: 'Enter your email'),
        ),
      ),
    );
    final [field] = withId(tester, 'email');
    // The message is the field's hint, and a child with no identifier: never `email-error`.
    expect(field.getSemanticsData().hint, 'Enter your email');
    expect(withId(tester, 'email-error'), isEmpty);
    handle.dispose();
  });

  testWidgets('a Key is not an identifier', (tester) async {
    final handle = tester.ensureSemantics();
    await pump(tester, const TextField(key: ValueKey('email')));
    expect(withId(tester, 'email'), isEmpty);
    handle.dispose();
  });
}
