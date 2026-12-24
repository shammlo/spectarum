import 'package:flutter/semantics.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:spectarum_demo_flutter/main.dart';

import 'semantics.dart';

/// The one node an identifier is on; the test fails if there is none, or several.
SemanticsNode one(WidgetTester tester, String id) {
  final nodes = withId(tester, id);
  expect(nodes, hasLength(1), reason: 'the identifier "$id"');
  return nodes.single;
}

Future<void> enter(WidgetTester tester, String id, String text) async {
  await tester.enterText(
    find.descendant(
      of: find.bySemanticsIdentifier(id),
      matching: find.byType(EditableText),
    ),
    text,
  );
}

/// Scrolls the form back to its top: Flutter, like a phone, leaves what is off the screen out of
/// the tree Appium reads.
Future<void> toTop(WidgetTester tester) async {
  await tester.drag(find.byType(ListView), const Offset(0, 2000));
  await tester.pumpAndSettle();
}

Future<void> tap(WidgetTester tester, String id) async {
  // ensureVisible scrolls with an animation: let it finish before tapping.
  await tester.ensureVisible(find.bySemanticsIdentifier(id));
  await tester.pumpAndSettle();
  await tester.tap(find.bySemanticsIdentifier(id));
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('every part of the signup form has the id the specs use', (
    tester,
  ) async {
    final handle = tester.ensureSemantics();
    await tester.pumpWidget(const DemoApp());
    for (final id in ['email', 'password']) {
      expect(
        one(tester, id).getSemanticsData().hasFlag(SemanticsFlag.isTextField),
        isTrue,
      );
    }
    for (final id in ['plan-free', 'plan-team', 'terms']) {
      expect(
        hasInside(one(tester, id), SemanticsFlag.hasCheckedState),
        isTrue,
        reason: id,
      );
    }
    expect(hasInside(one(tester, 'submit'), SemanticsFlag.isButton), isTrue);
    expect(labelsIn(one(tester, 'submit')), 'Create account');
    expect(withId(tester, 'company'), isEmpty);
    await tap(tester, 'plan-team');
    expect(
      one(
        tester,
        'company',
      ).getSemanticsData().hasFlag(SemanticsFlag.isTextField),
      isTrue,
    );
    handle.dispose();
  });

  testWidgets('shows each error under its <field>-error id', (tester) async {
    final handle = tester.ensureSemantics();
    await tester.pumpWidget(const DemoApp());
    await tap(tester, 'plan-team');
    await enter(tester, 'password', 'short');
    await tap(tester, 'submit');
    await toTop(tester);
    expect(labelsIn(one(tester, 'email-error')), 'Enter your email');
    expect(labelsIn(one(tester, 'password-error')), 'Use 8 characters or more');
    expect(labelsIn(one(tester, 'company-error')), 'Enter your company');
    await tester.ensureVisible(find.bySemanticsIdentifier('terms'));
    await tester.pumpAndSettle();
    expect(
      labelsIn(one(tester, 'terms-error')),
      'Accept the terms to continue',
    );
    expect(withId(tester, 'success'), isEmpty);
    handle.dispose();
  });

  testWidgets('accepts a valid signup', (tester) async {
    final handle = tester.ensureSemantics();
    await tester.pumpWidget(const DemoApp());
    await enter(tester, 'email', 'sam@example.test');
    await enter(tester, 'password', 'long-enough');
    await tap(tester, 'terms');
    await tap(tester, 'submit');
    expect(labelsIn(one(tester, 'success')), 'Account created');
    handle.dispose();
  });

  testWidgets('the category form opens from its link, with ids on its parts', (
    tester,
  ) async {
    final handle = tester.ensureSemantics();
    await tester.pumpWidget(const DemoApp());
    await tester.tap(find.text('New category'));
    await tester.pumpAndSettle();
    for (final id in ['name', 'description']) {
      expect(
        one(tester, id).getSemanticsData().hasFlag(SemanticsFlag.isTextField),
        isTrue,
      );
    }
    await tap(tester, 'submit');
    expect(labelsIn(one(tester, 'name-error')), 'Enter a name');
    handle.dispose();
  });
}
