// The seats dropdown, the start date's picker and the deep-linked edit screen, as the driver
// meets them: ids where the spec looks, and the picker's input mode taking a typed date.
import 'dart:ui' show CheckedState;

import 'package:flutter/semantics.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:spectarum_demo_flutter/main.dart';

import 'semantics.dart';

SemanticsNode one(WidgetTester tester, String id) {
  final nodes = withId(tester, id);
  expect(nodes, hasLength(1), reason: 'the identifier "$id"');
  return nodes.single;
}

Future<void> tap(WidgetTester tester, String id) async {
  // ensureVisible scrolls with an animation: let it finish before tapping.
  await tester.ensureVisible(find.bySemanticsIdentifier(id));
  await tester.pumpAndSettle();
  await tester.tap(find.bySemanticsIdentifier(id));
  await tester.pumpAndSettle();
}

/// The text field of the open date picker, in input mode.
Finder pickerField() => find.descendant(
  of: find.byType(Dialog),
  matching: find.byType(EditableText),
);

void main() {
  testWidgets(
    'the seats dropdown shows its choice, and ids its options in the list only',
    (tester) async {
      final handle = tester.ensureSemantics();
      await tester.pumpWidget(const DemoApp());
      expect(labelsIn(one(tester, 'seats')), contains('Choose seats'));
      expect(withId(tester, 'seats-up-to-5'), isEmpty);
      await tap(tester, 'seats');
      for (final id in ['seats-1', 'seats-up-to-5', 'seats-up-to-20']) {
        one(tester, id);
      }
      await tester.tap(find.bySemanticsIdentifier('seats-up-to-5'));
      await tester.pumpAndSettle();
      expect(labelsIn(one(tester, 'seats')), contains('Up to 5'));
      // Closed again, the choice shows without its option's id.
      expect(withId(tester, 'seats-up-to-5'), isEmpty);
      handle.dispose();
    },
  );

  testWidgets(
    "the start date opens Flutter's date picker, whose input mode takes mm/dd/yyyy",
    (tester) async {
      final handle = tester.ensureSemantics();
      await tester.pumpWidget(const DemoApp());
      expect(labelsIn(one(tester, 'start')), 'Choose a date');
      await tap(tester, 'start');
      // What the driver looks for to know Flutter's date picker is open, then taps: a tooltip,
      // which Android 9 and up shows as the node's tooltip text.
      final toggle = find.byTooltip('Switch to input');
      expect(toggle, findsOneWidget);
      expect(
        tester.getSemantics(toggle).getSemanticsData().tooltip,
        'Switch to input',
      );
      await tester.tap(toggle);
      await tester.pumpAndSettle();
      expect(find.byTooltip('Switch to calendar'), findsOneWidget);
      // The field's semantics name it but not its format: the driver falls back to en_US
      // mm/dd/yyyy, as this app has no localizations of its own.
      final field = tester.getSemantics(pickerField()).getSemanticsData();
      expect(field.label, 'Enter Date');
      expect(field.hint, isNot(contains('mm/dd/yyyy')));
      await tester.enterText(pickerField(), '03/05/2025');
      await tester.tap(find.text('OK'));
      await tester.pumpAndSettle();
      expect(labelsIn(one(tester, 'start')), '2025-03-05');
      handle.dispose();
    },
  );

  testWidgets('the date picker keeps a date out of its range, saying so', (
    tester,
  ) async {
    await tester.pumpWidget(const DemoApp());
    await tap(tester, 'start');
    await tester.tap(find.byTooltip('Switch to input'));
    await tester.pumpAndSettle();
    await tester.enterText(pickerField(), '01/01/2031');
    await tester.tap(find.text('OK'));
    await tester.pumpAndSettle();
    expect(find.text('Out of range.'), findsOneWidget);
    expect(find.byType(Dialog), findsOneWidget);
  });

  testWidgets('a deep link to /categories/12/edit opens the edit screen', (
    tester,
  ) async {
    final handle = tester.ensureSemantics();
    await tester.pumpWidget(const DemoApp());
    await tester.binding.handlePushRoute('/categories/12/edit');
    await tester.pumpAndSettle();
    expect(find.text('Edit category'), findsOneWidget);
    for (final id in ['name', 'description']) {
      expect(
        one(tester, id).getSemanticsData().hasFlag(SemanticsFlag.isTextField),
        isTrue,
      );
    }
    handle.dispose();
  });
  testWidgets('a deep link that starts the app opens the edit screen', (
    tester,
  ) async {
    // Android gives a starting app the whole link as its first route, not only its path.
    tester.platformDispatcher.defaultRouteNameTestValue =
        'spectarum-demo://app/categories/12/edit';
    addTearDown(tester.platformDispatcher.clearDefaultRouteNameTestValue);
    await tester.pumpWidget(const DemoApp());
    await tester.pumpAndSettle();
    expect(find.text('Edit category'), findsOneWidget);
  });
  testWidgets(
    "Flutter's time picker: a toggle to text input, Hour and Minute fields, AM and PM",
    (tester) async {
      final handle = tester.ensureSemantics();
      TimeOfDay? picked;
      await tester.pumpWidget(
        MaterialApp(
          home: Builder(
            builder: (context) => TextButton(
              onPressed: () async {
                picked = await showTimePicker(
                  context: context,
                  initialTime: const TimeOfDay(hour: 9, minute: 30),
                );
              },
              child: const Text('time'),
            ),
          ),
        ),
      );
      await tester.tap(find.text('time'));
      await tester.pumpAndSettle();
      // What the driver looks for to know the time picker is open, then taps.
      final toggle = find.byTooltip('Switch to text input mode');
      expect(toggle, findsOneWidget);
      await tester.tap(toggle);
      await tester.pumpAndSettle();
      expect(find.byTooltip('Switch to dial picker mode'), findsOneWidget);
      final fields = find.descendant(
        of: find.byType(Dialog),
        matching: find.byType(EditableText),
      );
      expect(fields, findsNWidgets(2));
      final labels = [
        for (final field in fields.evaluate())
          tester
              .getSemantics(find.byWidget(field.widget))
              .getSemanticsData()
              .label,
      ];
      expect(labels, ['Hour', 'Minute']);
      // AM and PM are checkable, the chosen one checked.
      final am = tester.getSemantics(find.text('AM')).getSemanticsData();
      expect(am.flagsCollection.isChecked, CheckedState.isTrue);
      await tester.enterText(fields.first, '7');
      await tester.enterText(fields.last, '05');
      await tester.tap(find.text('PM'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('OK'));
      await tester.pumpAndSettle();
      expect(picked, const TimeOfDay(hour: 19, minute: 5));
      handle.dispose();
    },
  );
}
